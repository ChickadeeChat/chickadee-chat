// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage, SoundboardClipMeta } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { FakeDataChannel, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import {
  FETCH_RETRY_DELAY_MS,
  MAX_FETCH_ATTEMPTS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  SYNC_BUDGET_WINDOW_MS,
  SYNC_BYTE_BUDGET_PER_PEER,
} from '../webrtc/soundboardSyncPolicy';
import { resetPresence, writePresence } from '../lib/presence';
import { applyPresenceUpdate } from './presenceReducer';
import { useSoundboardSync, type SoundboardSyncArgs } from './useSoundboardSync';
const link = vi.hoisted(() => ({ allowed: true, refused: new Set<string>(), verdictListeners: new Set<() => void>() }));
vi.mock('../lib/spaceCipher', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/spaceCipher')>()),
  allowsDirectLink: (peerId: string) => link.allowed && !link.refused.has(peerId),
  onLinkVerdicts: (listener: () => void) => {
    link.verdictListeners.add(listener);
    return () => link.verdictListeners.delete(listener);
  },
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

const soundboard = {
  cache: {
    hasMany: vi.fn(),
    read: vi.fn(),
    beginWrite: vi.fn(),
    writeChunk: vi.fn(),
    endWrite: vi.fn(),
    abortWrite: vi.fn(),
  },
  storage: { onCleared: vi.fn() },
};

beforeAll(() => {
  window.chickadee = { soundboard } satisfies BridgeStub as unknown as typeof window.chickadee;
});

let restoreRtc: () => void;
beforeEach(() => {
  resetPresence();
  link.allowed = true;
  link.refused.clear();
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  vi.clearAllMocks();
  // Only this device's own clip is on disk, so a peer's clips always need pulling.
  soundboard.cache.hasMany.mockImplementation(async (hashes: string[]) => hashes.map((hash) => hash === 'mine'));
  soundboard.cache.read.mockResolvedValue(new Uint8Array(4));
  soundboard.cache.beginWrite.mockResolvedValue(true);
  soundboard.cache.writeChunk.mockResolvedValue(undefined);
  soundboard.cache.endWrite.mockResolvedValue(undefined);
  soundboard.cache.abortWrite.mockResolvedValue(undefined);
  soundboard.storage.onCleared.mockReturnValue(() => {});
});
afterEach(() => {
  // A hook left mounted stays subscribed to the shared presence store and reacts to the next test's writes.
  cleanup();
  restoreRtc();
  vi.useRealTimers();
});

const clip = (hash: string): SoundboardClipMeta => ({ hash, name: hash, durationMs: 100, sizeBytes: 4, group: 'g' });
const peer = (id: string, userId: string, hashes: string[]) =>
  ({ id, userId, soundboardClips: hashes.map(clip) }) as unknown as SeenPeer;
const MINE = new Set(['mine']);

/** `peers` is the room as presence reports it; the rest are the hook's own arguments. */
function mount({ peers = [], ...initial }: Partial<SoundboardSyncArgs> & { peers?: SeenPeer[] } = {}) {
  writePresence((s) => ({ ...s, peers }));
  let listener: ((message: ServerMessage) => void) | null = null;
  const sent: ClientMessage[] = [];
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
    (props: Partial<SoundboardSyncArgs>) =>
      useSoundboardSync({
        send,
        subscribe,
        iceServers: [],
        enabled: true,
        customEnabled: true,
        activeOwnHashes: new Set(),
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

const request = (requestId: string, hashes: string[]) => ({ type: 'soundboard-fetch-request', requestId, hashes });
const signal = (requestId: string, type: 'offer' | 'answer', sdp = 'x') => ({
  type: 'soundboard-fetch-signal',
  requestId,
  box: JSON.stringify({ sdp: { type, sdp } }),
});
const cancel = (requestId: string, reason = 'cancelled') => ({ type: 'soundboard-fetch-cancel', requestId, reason });

describe('soundboard sync: pulling', () => {
  it('asks the first peer advertising missing clips, after the startup delay, over one link', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1', 'h2'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS - 10);
    expect(m.ofType('soundboard-fetch-request')).toEqual([]);

    await flush(20);
    const [req] = m.ofType('soundboard-fetch-request');
    expect(req).toEqual({ type: 'soundboard-fetch-request', to: 'peer-a', requestId: req.requestId, hashes: ['h1', 'h2'] });
    expect(['h1', 'h2'].map(m.hook.result.current.availability.of)).toEqual(['syncing', 'syncing']);

    m.deliver('peer-a', signal(req.requestId, 'offer'));
    await flush();
    const dc = new FakeDataChannel(req.requestId);
    act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
    dc.readyState = 'open';
    for (const _ of ['h1', 'h2']) {
      dc.deliver(new ArrayBuffer(4));
      dc.deliverControl({ t: 'done' });
      await flush();
    }
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(soundboard.cache.beginWrite.mock.calls).toEqual([['h1'], ['h2']]);
    expect(['h1', 'h2'].map(m.hook.result.current.availability.of)).toEqual(['ready', 'ready']);
  });

  it('lets the clips of a failed request go, and asks again after the retry delay', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [first] = m.ofType('soundboard-fetch-request');
    m.deliver('peer-a', cancel(first.requestId, 'busy'));
    expect(m.hook.result.current.availability.of('h1')).toBe('unavailable');

    await flush(FETCH_RETRY_DELAY_MS);
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toEqual(['peer-a', 'peer-a']);
  });

  it('gives up on a clip after its last attempt, and tries again once its owner shares it again', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
      const requests = m.ofType('soundboard-fetch-request');
      expect(requests).toHaveLength(attempt);
      m.deliver('peer-a', cancel(requests[attempt - 1].requestId, 'busy'));
      await flush(FETCH_RETRY_DELAY_MS);
      await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    }
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(MAX_FETCH_ATTEMPTS);

    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-a', 'user-a', [])] })));
    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-a', 'user-a', ['h1'])] })));
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(MAX_FETCH_ATTEMPTS + 1);
  });

  it('asks a peer it skipped over its byte budget again once the window lapses', async () => {
    const whole = { id: 'peer-a', userId: 'user-a', soundboardClips: [{ ...clip('h1'), sizeBytes: SYNC_BYTE_BUDGET_PER_PEER }] };
    const m = mount({ peers: [whole as unknown as SeenPeer] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [first] = m.ofType('soundboard-fetch-request');
    m.deliver('peer-a', cancel(first.requestId, 'busy'));
    await flush(FETCH_RETRY_DELAY_MS);
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(1);

    await flush(SYNC_BUDGET_WINDOW_MS);
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(2);
  });

  // A speaking edge rebuilds `peers`; keyed on it, the wait would restart forever in a busy room.
  it('keeps waiting through a speaking edge', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(1000);
    act(() =>
      writePresence((s) =>
        applyPresenceUpdate(s, { type: 'speaking-state', from: 'peer-a', speaking: true } as ServerMessage),
      ),
    );
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS - 1000);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(1);
  });

  it('a link verdict landing does not hold back a plan already waiting', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS - 500);
    act(() => link.verdictListeners.forEach((listener) => listener()));
    await flush(500);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(1);
  });

  it("probes a clip once while its owner's manifest changes during the probe", async () => {
    const pending: { hashes: string[]; resolve: (have: boolean[]) => void }[] = [];
    soundboard.cache.hasMany.mockImplementation(
      (hashes: string[]) => new Promise<boolean[]>((resolve) => pending.push({ hashes, resolve })),
    );
    mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-a', 'user-a', ['h1', 'h2'])] })));
    expect(soundboard.cache.hasMany.mock.calls).toEqual([[['h1']], [['h2']]]);
    await act(async () => {
      for (const p of pending) p.resolve(p.hashes.map(() => false));
    });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
  });

  it('does not pull a clip whose probe started after the plan timer fired, until that probe answers', async () => {
    const pending: { hashes: string[]; resolve: (have: boolean[]) => void }[] = [];
    soundboard.cache.hasMany.mockImplementation(
      (hashes: string[]) => new Promise<boolean[]>((resolve) => pending.push({ hashes, resolve })),
    );
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-a', 'user-a', ['h1']), peer('peer-b', 'user-b', ['h2'])] })));
    expect(pending.map((p) => p.hashes)).toEqual([['h1'], ['h2']]);

    await act(async () => pending[0].resolve([false]));
    await flush();
    const asked = () => m.ofType('soundboard-fetch-request').flatMap((r) => (r as unknown as { hashes: string[] }).hashes);
    expect(asked()).not.toContain('h2');

    await act(async () => pending[1].resolve([false]));
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(asked()).toContain('h2');
  });

  it('asks the next owner of a clip when the key gate refuses the first', async () => {
    link.refused.add('peer-a');
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1']), peer('peer-b', 'user-b', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toEqual(['peer-b']);
  });

  it('takes a signal or a cancel only from the peer it asked', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.ofType('soundboard-fetch-request');
    m.deliver('peer-b', signal(req.requestId, 'offer', 'spoof'));
    m.deliver('peer-b', cancel(req.requestId));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(m.hook.result.current.availability.of('h1')).toBe('syncing');

    m.deliver('peer-a', signal(req.requestId, 'offer'));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
  });
});

describe('soundboard sync: race hunt findings', () => {
  it('S1: asks again once a link the key gate refused is allowed, though every attempt went on the refusals', async () => {
    link.allowed = false;
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
      await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
      await flush(FETCH_RETRY_DELAY_MS);
    }
    expect(m.ofType('soundboard-fetch-request')).toEqual([]);

    link.allowed = true;
    act(() => link.verdictListeners.forEach((listener) => listener()));
    await flush(FETCH_RETRY_DELAY_MS);
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toEqual(['peer-a']);
  });

  it('S2: a request to a peer who left frees its slot before the idle timeout', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1']), peer('peer-b', 'user-b', ['h2'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toEqual(['peer-a', 'peer-b']);

    // Leaving the Space rewrites the Space roster too, which is what the watcher keys on.
    act(() => writePresence((s) => ({ ...s, peers: [peer('peer-c', 'user-c', ['h3'])], spacePresence: [] })));
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    await flush(5_000);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toContain('peer-c');
  });

  it('S2: a request goes out again after our own session id changes', async () => {
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request')).toHaveLength(1);

    act(() => writePresence((s) => ({ ...s, selfId: 'me-2' })));
    await flush(FETCH_RETRY_DELAY_MS);
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    expect(m.ofType('soundboard-fetch-request').map((r) => r.to)).toEqual(['peer-a', 'peer-a']);
  });

  it('S3: Clear synced sounds mid-pull does not ask the possessor again for a clip already on its way', async () => {
    let cleared = (): void => {};
    soundboard.storage.onCleared.mockImplementation((listener: () => void) => {
      cleared = listener;
      return () => {};
    });
    const m = mount({ peers: [peer('peer-a', 'user-a', ['h1'])] });
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    const [req] = m.ofType('soundboard-fetch-request');

    act(() => cleared());
    await flush(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
    m.deliver('peer-a', signal(req.requestId, 'offer'));
    await flush();
    const dc = new FakeDataChannel(req.requestId);
    act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
    dc.readyState = 'open';
    dc.deliver(new ArrayBuffer(4));
    dc.deliverControl({ t: 'done' });
    await flush();

    expect(m.ofType('soundboard-fetch-request')).toHaveLength(1);
  });
});

describe('soundboard sync: serving', () => {
  it('serves only its own active clips, a clip it does not share riding as a skip', async () => {
    const m = mount({ activeOwnHashes: MINE });
    m.deliver('peer-a', request('r1', ['mine', 'other']));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);

    const dc = lastPeerConnection().channels[0];
    dc.open();
    await flush();
    dc.deliverControl({ t: 'ack-done' });
    await flush();
    expect(soundboard.cache.read.mock.calls).toEqual([['mine']]);
    expect(dc.controls()).toContainEqual({ t: 'skip' });
  });

  it('declines a request for nothing it shares at once, with no connection and no cache probe', async () => {
    const m = mount({ activeOwnHashes: MINE });
    m.deliver('peer-a', request('r1', ['other']));
    expect(m.ofType('soundboard-fetch-cancel')).toEqual([
      { type: 'soundboard-fetch-cancel', to: 'peer-a', requestId: 'r1', reason: 'unavailable' },
    ]);
    await flush();
    expect(soundboard.cache.hasMany).not.toHaveBeenCalled();
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('asks again when a queued request gets its link, so a clip deactivated meanwhile is not served', async () => {
    const m = mount({ activeOwnHashes: MINE });
    for (const i of [0, 1, 2, 3]) m.deliver(`peer-${i}`, request(`r${i}`, ['mine']));
    await flush();
    m.hook.rerender({ activeOwnHashes: new Set() });
    m.deliver('peer-0', cancel('r0'));
    await flush();
    expect(m.ofType('soundboard-fetch-cancel')).toEqual([
      { type: 'soundboard-fetch-cancel', to: 'peer-3', requestId: 'r3', reason: 'unavailable' },
    ]);
    expect(FakePeerConnection.instances).toHaveLength(3);
  });

  it('serves three at once, queues sixteen, turns the next away busy, and drains as links end', async () => {
    const m = mount({ activeOwnHashes: MINE });
    for (let i = 0; i < 20; i += 1) m.deliver(`peer-${i}`, request(`r${i}`, ['mine']));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(3);
    expect(m.ofType('soundboard-fetch-cancel')).toEqual([
      { type: 'soundboard-fetch-cancel', to: 'peer-19', requestId: 'r19', reason: 'busy' },
    ]);

    m.deliver('peer-0', cancel('r0'));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(4);
  });

  it('serves one request per peer at a time, turning a second from the same peer away busy', async () => {
    const m = mount({ activeOwnHashes: MINE });
    m.deliver('peer-a', request('r1', ['mine']));
    m.deliver('peer-a', request('r2', ['mine']));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(m.ofType('soundboard-fetch-cancel')).toEqual([
      { type: 'soundboard-fetch-cancel', to: 'peer-a', requestId: 'r2', reason: 'busy' },
    ]);
  });

  it('ends what it is sending when custom clips go off, and ignores what arrives after', async () => {
    const m = mount({ activeOwnHashes: MINE });
    m.deliver('peer-a', request('r1', ['mine']));
    await flush();
    m.hook.rerender({ activeOwnHashes: MINE, customEnabled: false });
    expect(FakePeerConnection.instances[0].closed).toBe(true);

    m.deliver('peer-a', request('r2', ['mine']));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('takes a signal or a cancel for a serve only from the peer that asked', async () => {
    const m = mount({ activeOwnHashes: MINE });
    m.deliver('peer-a', request('r1', ['mine']));
    await flush();
    const pc = FakePeerConnection.instances[0];
    m.deliver('peer-b', signal('r1', 'answer', 'spoof'));
    m.deliver('peer-b', cancel('r1'));
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(pc.closed).toBe(false);

    m.deliver('peer-a', signal('r1', 'answer', 'real'));
    await flush();
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'real' });
  });
});
