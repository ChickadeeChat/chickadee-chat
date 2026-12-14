// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageMeta, ClientMessage, ServerMessage } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { FakeDataChannel, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import { resetPresence, writePresence } from '../lib/presence';
import { useChatImages, type ChatImagesArgs, type OwnChatImage } from './useChatImages';
vi.mock('../lib/spaceCipher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/spaceCipher')>()),
  allowsDirectLink: () => true,
  // Sealing is proved in spaceCipher.test.ts: here a box is the payload's JSON, and junk opens to null.
  sealSignal: (_to: string, _type: string, _requestId: string | null, payload: object, send: (box: string) => void) => send(JSON.stringify(payload)),
  openSignal: (_from: string, _type: string, _requestId: string | null, box: string, deliver: (payload: object | null) => void) => {
    try {
      deliver(JSON.parse(box) as object);
    } catch {
      deliver(null);
    }
  },
}));

const chatImages = {
  hasMany: vi.fn(),
  read: vi.fn(),
  cache: {
    beginWrite: vi.fn(),
    writeChunk: vi.fn(),
    endWrite: vi.fn(),
    abortWrite: vi.fn(),
    onAdded: vi.fn(),
  },
  storage: { onCleared: vi.fn() },
};

beforeAll(() => {
  window.chickadee = { chatImages } satisfies BridgeStub as unknown as typeof window.chickadee;
});

let restoreRtc: () => void;
beforeEach(() => {
  resetPresence();
  writePresence((s) => ({ ...s, peers: PEERS, spacePresence: PEERS.map((peer) => ({ peer, roomId: 'room-1' })) }));
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  vi.clearAllMocks();
  chatImages.hasMany.mockImplementation(async (items: unknown[]) => items.map(() => true));
  chatImages.read.mockResolvedValue(new Uint8Array(4));
  chatImages.cache.beginWrite.mockResolvedValue(true);
  chatImages.cache.writeChunk.mockResolvedValue(undefined);
  chatImages.cache.endWrite.mockResolvedValue(undefined);
  chatImages.cache.abortWrite.mockResolvedValue(undefined);
  chatImages.cache.onAdded.mockReturnValue(() => {});
  chatImages.storage.onCleared.mockReturnValue(() => {});
});
afterEach(() => {
  restoreRtc();
  vi.useRealTimers();
});

const PEERS = [
  { id: 'peer-a', userId: 'user-a' },
  { id: 'peer-b', userId: 'user-b' },
] as SeenPeer[];
const MINE = new Map<string, OwnChatImage>([['mine', { mime: 'image/webp' }]]);

const image = (hash: string): ChatImageMeta => ({ hash, mime: 'image/webp', width: 10, height: 10, sizeBytes: 4 });

function mount(initial: Partial<ChatImagesArgs> = {}) {
  let listener: ((message: ServerMessage) => void) | null = null;
  const sent: ClientMessage[] = [];
  // Stable, like signaling's: a new subscribe per render would resubscribe each time.
  const send = (m: ClientMessage): void => {
    sent.push(m);
  };
  const subscribe = (l: (message: ServerMessage) => void) => {
    listener = l;
    return () => {
      listener = null;
    };
  };
  const hook = renderHook(
    (props: Partial<ChatImagesArgs>) =>
      useChatImages({
        send,
        subscribe,
        iceServers: [],
        enabled: true,
        mode: 'auto',
        spaceId: 'space-1',
        ownImages: new Map(),
        ...props,
      }),
    { initialProps: initial },
  );
  const deliver = (from: string, msg: Record<string, unknown>): void => {
    act(() => listener?.({ from, ...msg } as unknown as ServerMessage));
  };
  const ofType = (type: ClientMessage['type']) => sent.filter((m) => m.type === type) as (ClientMessage & { to: string; requestId: string })[];
  return { hook, sent, deliver, ofType };
}

const flush = (ms = 1): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const request = (requestId: string, hashes = ['mine']) => ({ type: 'chat-image-fetch-request', requestId, hashes });

/** Queues images from a sender and lets the debounce send the one request for them. */
async function pullFrom(m: ReturnType<typeof mount>, fromUserId: string, hashes: string[]): Promise<string> {
  act(() => {
    for (const hash of hashes) m.hook.result.current.queueFromMessage(image(hash), fromUserId);
  });
  await flush(1000);
  return m.ofType('chat-image-fetch-request').at(-1)?.requestId as string;
}

/** Answers the sender's offer and opens the channel it would have created. */
async function connect(m: ReturnType<typeof mount>, from: string, requestId: string): Promise<FakeDataChannel> {
  m.deliver(from, { type: 'chat-image-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'x' } }) });
  await flush();
  const dc = new FakeDataChannel(requestId);
  act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
  dc.readyState = 'open';
  return dc;
}

async function land(dc: FakeDataChannel): Promise<void> {
  dc.deliver(new ArrayBuffer(4));
  dc.deliverControl({ t: 'done' });
  await flush();
}

describe('chat images: pulling', () => {
  it('pulls a burst of images from one sender as one request over one connection', async () => {
    const m = mount();
    const hashes = ['h1', 'h2', 'h3'];
    const requestId = await pullFrom(m, 'user-a', hashes);
    expect(m.ofType('chat-image-fetch-request')).toEqual([
      { type: 'chat-image-fetch-request', to: 'peer-a', requestId, hashes },
    ]);
    expect(hashes.map(m.hook.result.current.stateFor)).toEqual(['loading', 'loading', 'loading']);

    const dc = await connect(m, 'peer-a', requestId);
    for (const _ of hashes) await land(dc);

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(chatImages.cache.beginWrite.mock.calls).toEqual(hashes.map((hash) => [hash, 'image/webp']));
    expect(hashes.map(m.hook.result.current.stateFor)).toEqual(['ready', 'ready', 'ready']);
  });

  it('marks an image the sender skipped unavailable while the rest still land', async () => {
    const m = mount();
    const requestId = await pullFrom(m, 'user-a', ['h1', 'h2', 'h3']);
    const dc = await connect(m, 'peer-a', requestId);
    await land(dc);
    dc.deliverControl({ t: 'skip' });
    await flush();
    await land(dc);
    expect(['h1', 'h2', 'h3'].map(m.hook.result.current.stateFor)).toEqual(['ready', 'unavailable', 'ready']);
  });

  it('gives up on a sender who never answers, leaves the image retryable, and says so', async () => {
    const m = mount();
    const requestId = await pullFrom(m, 'user-a', ['h1']);
    await flush(90_000);
    expect(m.hook.result.current.stateFor('h1')).toBe('unavailable');
    expect(m.ofType('chat-image-fetch-cancel')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-a', requestId, reason: 'cancelled' },
    ]);
  });

  it('marks an image from someone no longer here unavailable without asking anyone', async () => {
    const m = mount();
    await pullFrom(m, 'user-gone', ['h1']);
    expect(m.ofType('chat-image-fetch-request')).toEqual([]);
    expect(m.hook.result.current.stateFor('h1')).toBe('unavailable');
  });

  it('takes a signal or a cancel only from the sender it asked', async () => {
    const m = mount();
    const requestId = await pullFrom(m, 'user-a', ['h1']);
    m.deliver('peer-b', { type: 'chat-image-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'spoof' } }) });
    m.deliver('peer-b', { type: 'chat-image-fetch-cancel', requestId, reason: 'unavailable' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(m.hook.result.current.stateFor('h1')).toBe('loading');

    m.deliver('peer-a', { type: 'chat-image-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'real' } }) });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('keeps an image on its way through a cache Clear, and a click then does not ask the sender again', async () => {
    let cleared = (): void => {};
    chatImages.storage.onCleared.mockImplementation((listener: () => void) => {
      cleared = listener;
      return () => {};
    });
    const m = mount();
    const requestId = await pullFrom(m, 'user-a', ['h1']);

    act(() => cleared());
    expect(m.hook.result.current.stateFor('h1')).toBe('loading');
    act(() => m.hook.result.current.loadImage(image('h1'), 'user-a'));
    await flush(1000);
    expect(m.ofType('chat-image-fetch-request')).toHaveLength(1);

    await land(await connect(m, 'peer-a', requestId));
    expect(m.hook.result.current.stateFor('h1')).toBe('ready');
  });

  it('drops a cache probe answered after a Clear, so a cleared image never reads ready', async () => {
    let cleared = (): void => {};
    chatImages.storage.onCleared.mockImplementation((listener: () => void) => {
      cleared = listener;
      return () => {};
    });
    let answer = (_found: boolean[]): void => {};
    chatImages.hasMany.mockImplementation(() => new Promise<boolean[]>((resolve) => (answer = resolve)));
    const m = mount({ mode: 'manual' });

    act(() => m.hook.result.current.probe([image('h1')]));
    act(() => cleared());
    answer([true]);
    await flush();
    expect(m.hook.result.current.stateFor('h1')).toBe('manual');
  });
});

describe('chat images: serving', () => {
  it('declines an image it did not post, without a connection or a cache read', async () => {
    const m = mount({ ownImages: MINE });
    m.deliver('peer-a', request('r1', ['theirs']));
    expect(m.sent).toEqual([{ type: 'chat-image-fetch-cancel', to: 'peer-a', requestId: 'r1', reason: 'unavailable' }]);
    await flush();
    expect(chatImages.hasMany).not.toHaveBeenCalled();
    expect(chatImages.read).not.toHaveBeenCalled();
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it("serves a whisper's image to its thread's members alone", async () => {
    const m = mount({ ownImages: new Map([['mine', { mime: 'image/webp', members: ['user-b'] }]]) });
    m.deliver('peer-a', request('r1'));
    m.deliver('peer-b', request('r2'));
    await flush();
    expect(m.ofType('chat-image-fetch-cancel')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-a', requestId: 'r1', reason: 'unavailable' },
    ]);
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('opens two links, queues sixteen more requests, turns the next away busy, and drains as links end', async () => {
    const m = mount({ ownImages: MINE });
    for (let i = 0; i < 19; i += 1) m.deliver(`peer-${i}`, request(`r${i}`));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(m.ofType('chat-image-fetch-cancel')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-18', requestId: 'r18', reason: 'busy' },
    ]);

    m.deliver('peer-0', { type: 'chat-image-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(3);
  });

  it('serves one request per peer at a time, turning a second from the same peer away busy', async () => {
    const m = mount({ ownImages: MINE });
    m.deliver('peer-a', request('r1'));
    m.deliver('peer-a', request('r2'));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(m.ofType('chat-image-fetch-cancel')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-a', requestId: 'r2', reason: 'busy' },
    ]);
  });

  it('asks again when a queued request gets its link, so a retracted image is not served', async () => {
    const m = mount({ ownImages: MINE });
    for (const i of [0, 1, 2]) m.deliver(`peer-${i}`, request(`r${i}`));
    await flush();
    m.hook.rerender({ ownImages: new Map() });
    m.deliver('peer-0', { type: 'chat-image-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    await flush();
    expect(m.ofType('chat-image-fetch-cancel').filter((c) => c.requestId === 'r2')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-2', requestId: 'r2', reason: 'unavailable' },
    ]);
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('takes a signal or a cancel only from the peer that asked', async () => {
    const m = mount({ ownImages: MINE });
    m.deliver('peer-a', request('r1'));
    await flush();
    const pc = FakePeerConnection.instances[0];
    m.deliver('peer-b', { type: 'chat-image-fetch-signal', requestId: 'r1', box: JSON.stringify({ sdp: { type: 'answer', sdp: 'spoof' } }) });
    m.deliver('peer-b', { type: 'chat-image-fetch-cancel', requestId: 'r1', reason: 'cancelled' });
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(pc.closed).toBe(false);

    m.deliver('peer-a', { type: 'chat-image-fetch-signal', requestId: 'r1', box: JSON.stringify({ sdp: { type: 'answer', sdp: 'real' } }) });
    await flush();
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'real' });
  });
});

describe('chat images: teardown and identity', () => {
  it('ends every pull and every serve on a Space change, and tells both peers', async () => {
    const m = mount({ ownImages: MINE });
    m.deliver('peer-a', request('r1'));
    await flush();
    const requestId = await pullFrom(m, 'user-b', ['h1']);
    await connect(m, 'peer-b', requestId);
    expect(FakePeerConnection.instances).toHaveLength(2);

    m.hook.rerender({ spaceId: 'space-2' });
    expect(FakePeerConnection.instances.every((pc) => pc.closed)).toBe(true);
    expect(m.ofType('chat-image-fetch-cancel')).toEqual([
      { type: 'chat-image-fetch-cancel', to: 'peer-b', requestId, reason: 'cancelled' },
      { type: 'chat-image-fetch-cancel', to: 'peer-a', requestId: 'r1', reason: 'unavailable' },
    ]);
    expect(m.hook.result.current.stateFor('h1')).toBe('manual');
  });

  it('turning chat off ends everything and ignores what arrives after', async () => {
    const m = mount({ ownImages: MINE });
    m.deliver('peer-a', request('r1'));
    await flush();
    m.hook.rerender({ enabled: false });
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    expect(m.hook.result.current.stateFor('h1')).toBe('hidden');

    m.deliver('peer-a', request('r2'));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  // ChatPanel builds every row's actions on loadImage, so a new one per App render re-rendered the whole log.
  it('keeps its functions across renders, and changes stateFor only when an image does', () => {
    const m = mount();
    const first = m.hook.result.current;
    m.hook.rerender({});
    for (const name of ['queueFromMessage', 'loadImage', 'probe', 'stateFor'] as const) {
      expect(m.hook.result.current[name], name).toBe(first[name]);
    }
    act(() => m.hook.result.current.loadImage(image('h1'), 'user-a'));
    expect(m.hook.result.current.stateFor).not.toBe(first.stateFor);
    expect(m.hook.result.current.loadImage).toBe(first.loadImage);
  });
});
