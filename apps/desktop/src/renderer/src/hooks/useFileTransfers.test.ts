// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';
import { FakeDataChannel, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import { resetPresence, writePresence } from '../lib/presence';
import type { FileTransfersArgs } from './useFileTransfers';
import type { MessageListener } from './useSignaling';

const { notify, playCue } = vi.hoisted(() => ({ notify: vi.fn(() => true), playCue: vi.fn(() => true) }));
vi.mock('../lib/notify', () => ({ notify }));
// Sealing, opening and the link verdict are proved in spaceCipher.test.ts; here offers travel as sent and a test sets `linkable`.
const cipher = vi.hoisted(() => ({ linkable: true }));
vi.mock('../lib/spaceCipher', async (original) => ({
  ...(await original<typeof import('../lib/spaceCipher')>()),
  allowsDirectLink: () => cipher.linkable,
  sealOffer: (_to: string, _id: string, offer: object, send: (sealed: { box: string }) => void) => send({ box: JSON.stringify(offer) }),
  openOffer: async (msg: { box: string }) => {
    try {
      return JSON.parse(msg.box) as object;
    } catch {
      return null;
    }
  },
  // A box is the payload's JSON, and junk opens to null.
  sealSignal: (_to: string, _type: string, _requestId: string | null, payload: object, send: (box: string) => void) => send(JSON.stringify(payload)),
  openSignal: (_from: string, _type: string, _requestId: string | null, box: string, deliver: (payload: object | null) => void) => {
    try {
      deliver(JSON.parse(box) as object);
    } catch {
      deliver(null);
    }
  },
}));
vi.mock('../lib/sfx', async (original) => ({ ...(await original<typeof import('../lib/sfx')>()), playCue }));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import.
let useFileTransfers: typeof import('./useFileTransfers').useFileTransfers;
let writeSetting: typeof import('../lib/settings').writeSetting;

const bridge = {
  beginSave: vi.fn(),
  beginAutoSave: vi.fn(),
  beginBatchSave: vi.fn(),
  authorizeAutoBatch: vi.fn(),
  beginBatchFileSave: vi.fn(),
  writeChunk: vi.fn(),
  endSave: vi.fn(),
  abortSave: vi.fn(),
  releaseBatch: vi.fn(),
  showInFolder: vi.fn(),
  freeSpace: vi.fn(),
};

type ToastAction = number | 'click' | { reply: string };
/** The OS toast's half of the bridge; `press` is a use of the toast shown under that id: a button's index, or a click on it. */
const toasts = {
  close: vi.fn(),
  onAction: vi.fn((listener: (id: string, action: ToastAction) => void) => {
    toasts.listener = listener;
    return () => {};
  }),
  listener: null as ((id: string, action: ToastAction) => void) | null,
};
const press = (id: string, action: ToastAction): Promise<void> =>
  act(async () => {
    toasts.listener?.(id, action);
  });

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'me', autoAcceptEnabled: false, autoAcceptUsers: [] },
    saveSettings: vi.fn(),
    fileTransfer: bridge,
    notifications: toasts,
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ useFileTransfers } = await import('./useFileTransfers'));
  ({ writeSetting } = await import('../lib/settings'));
});

let restoreRtc: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  cipher.linkable = true;
  notify.mockClear();
  playCue.mockClear();
  toasts.close.mockClear();
  for (const fn of Object.values(bridge)) fn.mockReset();
  bridge.beginSave.mockResolvedValue('D:/in/a.txt');
  bridge.beginAutoSave.mockResolvedValue('D:/Downloads/a.txt');
  bridge.beginBatchSave.mockResolvedValue('D:/in');
  bridge.authorizeAutoBatch.mockResolvedValue('D:/Downloads');
  bridge.beginBatchFileSave.mockImplementation(async (_batch: string, _file: string, name: string) => name);
  bridge.writeChunk.mockResolvedValue(undefined);
  bridge.endSave.mockResolvedValue('D:/in/file');
  bridge.abortSave.mockResolvedValue(undefined);
  bridge.releaseBatch.mockResolvedValue(undefined);
  bridge.freeSpace.mockResolvedValue(null);
  writeSetting('transferLimitScope', 'room');
  writeSetting('incomingFiles', 'everyone');
  writeSetting('autoAcceptEnabled', false);
  writeSetting('autoAcceptUsers', []);
});
afterEach(() => {
  cleanup();
  restoreRtc();
  vi.useRealTimers();
});

const PEER = { id: 'peer-a', userId: 'user-a', displayName: 'Alice' } as SeenPeer;
const FILES = [
  { name: 'a.txt', size: 3 },
  { name: 'b.txt', size: 2 },
  { name: 'c.txt', size: 4 },
];
const file = (name: string, size = 3): File => new File([new Uint8Array(size)], name);

type Sent = ClientMessage[];
type Msg = Record<string, unknown>;

type FetchRequest = Extract<ClientMessage, { type: 'file-fetch-request' }>;

/** A push's pull request: the one this side sent as its receiver, else the one a test delivers to its sender. */
const requestIdOf = (sent: Sent, id: string): string =>
  sent.find((m): m is FetchRequest => m.type === 'file-fetch-request' && m.transferId === id)?.requestId ?? `req-${id}`;

/**
 * The push wire in one place. These say what each side says and hears; the
 * tests below pin what a push does, so a change of wire rewrites only these.
 */
const wire = {
  /** The receiver's yes, as the sender hears it. */
  accept: (id: string): Msg => ({ type: 'file-fetch-request', requestId: `req-${id}`, transferId: id }),
  /** The receiver's no, as the sender hears it. */
  decline: (id: string): Msg => ({ type: 'file-cancel', transferId: id }),
  /** The sender taking back an offer nobody has answered yet. */
  withdraw: (id: string): Msg => ({ type: 'file-cancel', transferId: id }),
  /** The other side's SDP for this push. */
  signal: (sent: Sent, id: string, sdp: RTCSessionDescriptionInit): Msg => ({
    type: 'file-fetch-signal',
    requestId: requestIdOf(sent, id),
    box: JSON.stringify({ sdp }),
  }),
  /** The other side ending this push over signaling once it is under way. */
  stop: (sent: Sent, id: string): Msg => ({ type: 'file-fetch-cancel', requestId: requestIdOf(sent, id) }),
  accepted: (sent: Sent, id: string): boolean =>
    sent.some((m) => m.type === 'file-fetch-request' && m.transferId === id),
  declined: (sent: Sent, id: string): boolean => sent.some((m) => m.type === 'file-cancel' && m.transferId === id),
  withdrew: (sent: Sent, id: string): boolean => sent.some((m) => m.type === 'file-cancel' && m.transferId === id),
  stopped: (sent: Sent, id: string): boolean =>
    sent.some((m) => m.type === 'file-fetch-cancel' && m.requestId === requestIdOf(sent, id)),
  /** This side's SDP for this push. */
  signals: (sent: Sent, id: string): ClientMessage[] =>
    sent.filter((m) => m.type === 'file-fetch-signal' && m.requestId === requestIdOf(sent, id)),
};

function mount(overrides: Partial<FileTransfersArgs> = {}) {
  resetPresence();
  writePresence((s) => ({ ...s, spacePresence: [{ peer: PEER, roomId: null } as SeenSpacePresence] }));
  const listeners = new Set<MessageListener>();
  const sent: Sent = [];
  const hook = renderHook(() =>
    useFileTransfers({
      send: (m) => sent.push(m),
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      iceServers: [],
      windowFocused: true,
      setMirror: () => {},
      ...overrides,
    }),
  );
  const deliver = (msg: Msg): void => {
    act(() => listeners.forEach((l) => l({ from: PEER.id, ...msg } as unknown as ServerMessage)));
  };
  // An offer opens before it prompts. Several land in one tick, before any render.
  const offers = (msgs: Msg[]): Promise<void> =>
    act(async () => {
      for (const { transferId, ...offer } of msgs) listeners.forEach((l) => l({ from: PEER.id, type: 'file-offer', transferId, box: JSON.stringify(offer) } as unknown as ServerMessage));
    });
  const offer = (msg: Msg): Promise<void> => offers([msg]);
  return { hook, sent, deliver, offer, offers };
}

type Mounted = ReturnType<typeof mount>;

const advance = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const flush = (): Promise<void> => advance(1);

/** The sender's offer arrives and is answered, then the channel the sender made opens. */
async function openReceive({ sent, deliver }: Mounted, id: string): Promise<FakeDataChannel> {
  deliver(wire.signal(sent, id, { type: 'offer', sdp: 'x' }));
  await flush();
  const dc = new FakeDataChannel(id);
  act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
  act(() => dc.open());
  return dc;
}

/** Offers `files` to Alice and has her accept; the channel is the sender's, not yet open. */
async function acceptedSend({ hook, sent, deliver }: Mounted, files: File[]) {
  act(() => hook.result.current.sendFilesTo(PEER.userId, files));
  const offer = sent.filter((m) => m.type === 'file-offer').at(-1) as Extract<ClientMessage, { type: 'file-offer' }>;
  deliver(wire.accept(offer.transferId));
  await flush();
  return { id: offer.transferId, dc: lastPeerConnection().channels[0] };
}

describe('useFileTransfers: a batch rides one link', () => {
  it('a sender streams every file of an accepted batch over a single connection', async () => {
    const { hook, sent, deliver } = mount();
    const files = FILES.map((f) => file(f.name, f.size));
    act(() => hook.result.current.sendFilesTo(PEER.userId, files));
    const offer = sent.find((m) => m.type === 'file-offer');
    expect(JSON.parse((offer as Extract<ClientMessage, { type: 'file-offer' }>).box)).toMatchObject({ files: FILES, size: 9 });
    const id = (offer as Extract<ClientMessage, { type: 'file-offer' }>).transferId;

    deliver(wire.accept(id));
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);

    const dc = lastPeerConnection().channels[0] as FakeDataChannel;
    dc.open();
    for (let i = 0; i < files.length; i += 1) {
      await flush();
      expect(hook.result.current.cards.read()[0].fileIndex).toBe(i);
      dc.deliverControl({ t: 'ack-done' });
    }
    await flush();

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(dc.controls().filter((c) => c.t === 'done')).toHaveLength(3);
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'done', bytesDone: 9 });
    expect(wire.signals(sent, id)).toContainEqual(expect.objectContaining({ box: JSON.stringify({ sdp: { type: 'offer', sdp: 'fake-offer' } }) }));
  });

  it('a receiver saves each file of a batch into one picked folder, over one link', async () => {
    const mounted = mount();
    const { hook, sent, offer } = mounted;
    await offer({ transferId: 'batch-1', name: 'a.txt', size: 9, files: FILES });
    expect(hook.result.current.incomingOffer?.files).toHaveLength(3);

    act(() => hook.result.current.acceptIncoming());
    await flush();
    expect(bridge.beginBatchSave).toHaveBeenCalledTimes(1);
    expect(wire.accepted(sent, 'batch-1')).toBe(true);

    const dc = await openReceive(mounted, 'batch-1');
    expect(wire.signals(sent, 'batch-1')).toContainEqual(
      expect.objectContaining({ box: JSON.stringify({ sdp: { type: 'answer', sdp: 'fake-answer' } }) }),
    );
    for (const f of FILES) {
      dc.deliver(new Uint8Array(f.size).buffer);
      dc.deliverControl({ t: 'done' });
      await flush();
    }

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(bridge.beginBatchFileSave.mock.calls).toEqual([
      ['batch-1', 'batch-1:0', 'a.txt', undefined],
      ['batch-1', 'batch-1:1', 'b.txt', undefined],
      ['batch-1', 'batch-1:2', 'c.txt', undefined],
    ]);
    expect(dc.controls().filter((c) => c.t === 'ack-done')).toHaveLength(3);
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'done', canReveal: true });
    expect(bridge.releaseBatch).toHaveBeenCalledWith('batch-1');
  });

  it('a receiver asks the sender to keep under its download limit', async () => {
    writeSetting('transferLimitScope', 'always');
    const mounted = mount();
    await mounted.offer({ transferId: 'batch-2', name: 'a.txt', size: 9, files: FILES });
    act(() => mounted.hook.result.current.acceptIncoming());
    await flush();
    const dc = await openReceive(mounted, 'batch-2');
    expect(dc.controls()).toEqual([{ t: 'limit', bytesPerSec: 3_125_000 }]);
  });
});

describe('useFileTransfers: receiving a push', () => {
  it('shows one prompt at a time, and none while a Save As is open', async () => {
    let choose: (path: string | null) => void = () => {};
    bridge.beginSave.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          choose = resolve;
        }),
    );
    const { hook, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');

    act(() => hook.result.current.acceptIncoming());
    expect(hook.result.current.incomingOffer).toBeNull();
    act(() => hook.result.current.acceptIncoming());
    expect(bridge.beginSave).toHaveBeenCalledTimes(1);

    choose('D:/in/a.txt');
    await flush();
    expect(hook.result.current.incomingOffer?.transferId).toBe('t2');
  });

  it('saves one file under the name it will be saved as, over one link', async () => {
    const mounted = mount();
    const { hook, sent, offer } = mounted;
    await offer({ transferId: 't1', name: 'photo\u202Egpj.exe', size: 3 });
    expect(hook.result.current.incomingOffer?.name).toBe('photo_gpj.exe');

    act(() => hook.result.current.acceptIncoming());
    await flush();
    expect(bridge.beginSave).toHaveBeenCalledWith('t1', 'photo_gpj.exe');
    expect(wire.accepted(sent, 't1')).toBe(true);

    const dc = await openReceive(mounted, 't1');
    dc.deliver(new Uint8Array(3).buffer);
    dc.deliverControl({ t: 'done' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(bridge.endSave).toHaveBeenCalledWith('t1');
    expect(dc.controls()).toContainEqual({ t: 'ack-done' });
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'done', canReveal: true });
  });

  it('reports the accepted offer only once its receive starts, never for a cancelled Save As', async () => {
    const { hook, offer } = mount();
    const receiving = vi.fn();
    bridge.beginSave.mockResolvedValue(null);
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming(receiving));
    await flush();
    expect(receiving).not.toHaveBeenCalled();

    bridge.beginSave.mockResolvedValue('D:/in/b.txt');
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming(receiving));
    await flush();
    expect(receiving).toHaveBeenCalledTimes(1);
    expect(receiving.mock.calls[0][0]).toMatchObject({ transferId: 't2' });
  });

  // A flood of prompts would bury the menu that kicks its sender.
  it('holds at most three offers from one sender, declining the rest, a burst in one tick included', async () => {
    const { hook, sent, offer, offers } = mount();

    await offers(['t1', 't2', 't3', 't4', 't5'].map((transferId) => ({ transferId, name: 'a.txt', size: 3 })));

    expect(['t1', 't2', 't3', 't4', 't5'].map((id) => wire.declined(sent, id))).toEqual([false, false, false, true, true]);
    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');

    act(() => hook.result.current.declineIncoming());
    await offer({ transferId: 't6', name: 'b.txt', size: 3 });
    expect(wire.declined(sent, 't6')).toBe(false);
  });

  it('declines an offer from a sender whose Space key we do not share, with no prompt', async () => {
    const { hook, sent, offer } = mount();
    cipher.linkable = false;
    writePresence((s) => ({ ...s, spacePresence: [{ peer: { ...PEER, whisperKey: 'pk.mac' }, roomId: null } as SeenSpacePresence] }));
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    expect(hook.result.current.incomingOffer).toBeNull();
    expect(wire.declined(sent, 't1')).toBe(true);
  });

  it('tells the sender no, with no card or link, when declined, when the dialog closes, or when nobody may send', async () => {
    const { hook, sent, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    act(() => hook.result.current.declineIncoming());
    expect(wire.declined(sent, 't1')).toBe(true);

    bridge.beginSave.mockResolvedValue(null);
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    expect(wire.declined(sent, 't2')).toBe(true);

    writeSetting('incomingFiles', 'nobody');
    await offer({ transferId: 't3', name: 'c.txt', size: 3 });
    expect(hook.result.current.incomingOffer).toBeNull();
    expect(wire.declined(sent, 't3')).toBe(true);

    expect(hook.result.current.cards.read()).toEqual([]);
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('drops an offer its sender takes back, and gives back what an open dialog granted for it', async () => {
    let choose: (path: string | null) => void = () => {};
    bridge.beginSave.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          choose = resolve;
        }),
    );
    const { hook, sent, deliver, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    deliver(wire.withdraw('t2'));
    act(() => hook.result.current.acceptIncoming());
    deliver(wire.withdraw('t1'));
    choose('D:/in/a.txt');
    await flush();

    expect(bridge.abortSave).toHaveBeenCalledWith('t1');
    expect(wire.accepted(sent, 't1')).toBe(false);
    expect(hook.result.current.incomingOffer).toBeNull();
    expect(hook.result.current.cards.read()).toEqual([]);
  });

  it('lets a trusted sender skip every dialog, and says so while unfocused', async () => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
    const { hook, sent, offer } = mount({ windowFocused: false });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await offer({ transferId: 'b1', name: 'a.txt', size: 9, files: FILES });
    await flush();

    expect(bridge.beginAutoSave).toHaveBeenCalledWith('t1', 'a.txt');
    expect(bridge.authorizeAutoBatch).toHaveBeenCalledWith('b1');
    expect(bridge.beginSave).not.toHaveBeenCalled();
    expect(bridge.beginBatchSave).not.toHaveBeenCalled();
    expect(hook.result.current.incomingOffer).toBeNull();
    expect(wire.accepted(sent, 't1')).toBe(true);
    expect(wire.accepted(sent, 'b1')).toBe(true);
    expect(notify).toHaveBeenCalledWith('transfer', 'Receiving files', expect.stringContaining('Alice'));
  });

  it("falls back to the prompt when a trusted sender's dialog-less save cannot start, never declining", async () => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
    bridge.beginAutoSave.mockResolvedValue(null);
    const { hook, sent, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await flush();

    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');
    expect(wire.declined(sent, 't1')).toBe(false);
    expect(hook.result.current.cards.read()).toEqual([]);
  });

  const trustSender = (): void => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
  };

  it('ignores a second offer with the id of one whose dialog-less save is still claiming', async () => {
    trustSender();
    let finish: (path: string | null) => void = () => {};
    bridge.beginAutoSave.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          finish = resolve;
        }),
    );
    const { sent, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    finish('D:/Downloads/a.txt');
    await flush();

    expect(bridge.beginAutoSave).toHaveBeenCalledTimes(1);
    expect(wire.accepted(sent, 't1')).toBe(true);
    expect(wire.declined(sent, 't1')).toBe(false);
  });

  it('gives back what a dialog-less claim got when the sender takes the offer back mid-claim, and says nothing if it failed', async () => {
    trustSender();
    let finish: (path: string | null) => void = () => {};
    bridge.beginAutoSave.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          finish = resolve;
        }),
    );
    const { hook, sent, deliver, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    deliver(wire.withdraw('t1'));
    finish('D:/Downloads/a.txt');
    await flush();

    expect(bridge.abortSave).toHaveBeenCalledWith('t1');
    expect(wire.accepted(sent, 't1')).toBe(false);
    expect(hook.result.current.cards.read()).toEqual([]);
    expect(hook.result.current.incomingOffer).toBeNull();

    playCue.mockClear();
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    deliver(wire.withdraw('t2'));
    finish(null);
    await flush();

    expect(playCue).not.toHaveBeenCalled();
    expect(hook.result.current.incomingOffer).toBeNull();
  });

  it('holds the per-sender cap for a trusted sender whose saves cannot start', async () => {
    trustSender();
    bridge.beginAutoSave.mockResolvedValue(null);
    const { hook, sent, offers } = mount();
    await offers(['t1', 't2', 't3', 't4', 't5'].map((transferId) => ({ transferId, name: 'a.txt', size: 3 })));
    await flush();

    expect(['t1', 't2', 't3', 't4', 't5'].map((id) => wire.declined(sent, id))).toEqual([false, false, false, true, true]);
    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');
  });

  it('declines a push the picked destination has no room for, on a card that says so', async () => {
    bridge.freeSpace.mockResolvedValue(2);
    const { hook, sent, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming());
    await flush();

    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'error', error: 'Not enough disk space (3 B needed)' });
    expect(wire.declined(sent, 't1')).toBe(true);
    expect(wire.accepted(sent, 't1')).toBe(false);
    expect(bridge.abortSave).toHaveBeenCalledWith('t1');
  });

  it("falls back to the prompt when there is no room where a trusted sender's push would land", async () => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
    bridge.freeSpace.mockResolvedValue(2);
    const { hook, sent, offer } = mount();
    await offer({ transferId: 'b1', name: 'a.txt', size: 9, files: FILES });
    await flush();

    expect(hook.result.current.incomingOffer?.transferId).toBe('b1');
    expect(bridge.releaseBatch).toHaveBeenCalledWith('b1');
    expect(wire.accepted(sent, 'b1')).toBe(false);
    expect(wire.declined(sent, 'b1')).toBe(false);
  });

  it('answers an offer from its toast: Save takes no dialog, Decline says no, once each, and a click on it decides nothing', async () => {
    const { hook, sent, offer } = mount({ windowFocused: false });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await offer({ transferId: 't2', name: 'b.txt', size: 3 });
    expect(notify).toHaveBeenCalledWith('transfer', 'Incoming file', expect.stringContaining('Alice'), {
      id: 't1',
      actions: ['Save', 'Decline'],
    });

    await press('t2', 'click');
    expect(wire.declined(sent, 't2')).toBe(false);

    await press('t1', 0);
    await flush();
    expect(bridge.beginAutoSave).toHaveBeenCalledWith('t1', 'a.txt');
    expect(bridge.beginSave).not.toHaveBeenCalled();
    expect(wire.accepted(sent, 't1')).toBe(true);

    await press('t2', 1);
    expect(wire.declined(sent, 't2')).toBe(true);
    expect(hook.result.current.incomingOffer).toBeNull();
    expect(toasts.close).toHaveBeenCalledWith('t2');

    await press('t1', 1);
    expect(wire.declined(sent, 't1')).toBe(false);
  });

  it('says why once when a toast Save has no room, leaving the offer at the prompt with no Save to press again', async () => {
    bridge.freeSpace.mockResolvedValue(2);
    const { hook, sent, offer } = mount({ windowFocused: false });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    notify.mockClear();
    playCue.mockClear();

    await press('t1', 0);
    await flush();

    expect(notify.mock.calls).toEqual([
      ['transfer', "Couldn't save a.txt", 'Not enough disk space (3 B needed) · Open Chickadee to choose a folder', { id: 't1' }],
    ]);
    expect(playCue.mock.calls).toEqual([['transfer-failed']]);
    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');
    expect(wire.accepted(sent, 't1')).toBe(false);
    expect(wire.declined(sent, 't1')).toBe(false);
  });

  it("says the same when a trusted sender's batch cannot start, naming the batch and no lack of room", async () => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
    bridge.authorizeAutoBatch.mockResolvedValue(null);
    const { hook, offer } = mount({ windowFocused: false });
    await offer({ transferId: 'b1', name: 'a.txt', size: 9, files: FILES });
    await flush();

    expect(notify.mock.calls).toEqual([['transfer', "Couldn't save 3 files", 'Open Chickadee to choose a folder', { id: 'b1' }]]);
    expect(playCue.mock.calls).toEqual([['transfer-failed']]);
    expect(hook.result.current.incomingOffer?.transferId).toBe('b1');
  });

  it('leaves the telling to the prompt while the window is focused', async () => {
    writeSetting('autoAcceptEnabled', true);
    writeSetting('autoAcceptUsers', [{ userId: PEER.userId, displayName: PEER.displayName }]);
    bridge.freeSpace.mockResolvedValue(2);
    const { hook, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await flush();

    expect(notify).not.toHaveBeenCalled();
    expect(playCue.mock.calls).toEqual([['transfer-failed']]);
    expect(hook.result.current.incomingOffer?.transferId).toBe('t1');
  });

  it('withdraws the toast about a failed save once the sender takes the offer back', async () => {
    bridge.freeSpace.mockResolvedValue(2);
    const { hook, deliver, offer } = mount({ windowFocused: false });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    await press('t1', 0);
    await flush();
    toasts.close.mockClear();

    deliver(wire.withdraw('t1'));
    expect(toasts.close).toHaveBeenCalledWith('t1');
    expect(hook.result.current.incomingOffer).toBeNull();
  });

  it('ignores a toast button for an offer already at its Save As', async () => {
    bridge.beginSave.mockImplementation(() => new Promise<string | null>(() => {}));
    const { hook, sent, offer } = mount({ windowFocused: false });
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming());
    await press('t1', 1);
    expect(wire.declined(sent, 't1')).toBe(false);
  });

  it('ends a batch at its first failure, never opening the files after it', async () => {
    bridge.writeChunk.mockImplementation(async (id: string) => {
      if (id === 'b1:1') throw new Error('disk full');
    });
    const mounted = mount();
    const { hook, offer } = mounted;
    await offer({ transferId: 'b1', name: 'a.txt', size: 9, files: FILES });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    const dc = await openReceive(mounted, 'b1');
    dc.deliver(new Uint8Array(3).buffer);
    dc.deliverControl({ t: 'done' });
    await flush();
    dc.deliver(new Uint8Array(2).buffer);
    await flush();

    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'error', error: 'Write failed' });
    expect(bridge.beginBatchFileSave.mock.calls.map((call) => call[1])).toEqual(['b1:0', 'b1:1']);
    expect(dc.controls()).toContainEqual({ t: 'error', reason: 'Write failed' });
  });

  it('cancels a receive mid-file over its link and to its sender, dropping the partial file', async () => {
    const mounted = mount();
    const { hook, sent, offer } = mounted;
    await offer({ transferId: 't1', name: 'a.txt', size: 8 });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    const dc = await openReceive(mounted, 't1');
    dc.deliver(new Uint8Array(4).buffer);
    await flush();

    act(() => hook.result.current.cancel('t1'));
    await flush();
    expect(dc.controls()).toContainEqual({ t: 'cancel' });
    expect(wire.stopped(sent, 't1')).toBe(true);
    expect(bridge.abortSave).toHaveBeenCalledWith('t1');
    expect(lastPeerConnection().closed).toBe(true);
    expect(hook.result.current.cards.read()).toHaveLength(0);
  });
});

describe('useFileTransfers: sending a push', () => {
  it('gives up after 60 s without an answer, and tells the receiver', async () => {
    const { hook, sent } = mount();
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const id = hook.result.current.cards.read()[0].id;
    await advance(59_000);
    expect(hook.result.current.cards.read()[0].status).toBe('awaiting-accept');

    await advance(1_000);
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'error', error: 'No response' });
    expect(wire.withdrew(sent, id)).toBe(true);
  });

  it('settles declined when the receiver says no, and says nothing back', () => {
    const { hook, sent, deliver } = mount();
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const id = hook.result.current.cards.read()[0].id;
    deliver(wire.decline(id));
    expect(hook.result.current.cards.read()[0].status).toBe('declined');
    expect(wire.withdrew(sent, id)).toBe(false);
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('stops the answer clock once the receiver pulls, however late', async () => {
    const { hook, deliver } = mount();
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const id = hook.result.current.cards.read()[0].id;
    await advance(50_000);
    deliver(wire.accept(id));
    await flush();
    act(() => lastPeerConnection().channels[0].open());
    await advance(10_000);
    expect(hook.result.current.cards.read()[0].status).toBe('finishing');
  });

  it('ignores an offer naming a card already in the tray', async () => {
    const { hook, offer } = mount();
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const id = hook.result.current.cards.read()[0].id;
    await offer({ transferId: id, name: 'b.txt', size: 1 });
    expect(hook.result.current.incomingOffer).toBeNull();
  });

  it("completes only on the receiver's ack-done", async () => {
    const mounted = mount();
    const { dc } = await acceptedSend(mounted, [file('a.txt')]);
    act(() => dc.open());
    await flush();
    expect(dc.controls()).toContainEqual({ t: 'done' });
    expect(mounted.hook.result.current.cards.read()[0].status).toBe('finishing');

    act(() => dc.deliverControl({ t: 'ack-done' }));
    await flush();
    expect(mounted.hook.result.current.cards.read()[0]).toMatchObject({ status: 'done', bytesDone: 3 });
  });

  it('cancels over signaling before an answer, and over its link once sending', async () => {
    const mounted = mount();
    const { hook, sent } = mounted;
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const waiting = hook.result.current.cards.read()[0].id;
    act(() => hook.result.current.cancel(waiting));
    expect(wire.withdrew(sent, waiting)).toBe(true);
    expect(hook.result.current.cards.read()).toHaveLength(0);

    const { id, dc } = await acceptedSend(mounted, [file('b.txt')]);
    act(() => dc.open());
    await flush();
    act(() => hook.result.current.cancel(id));
    expect(dc.controls()).toContainEqual({ t: 'cancel' });
    expect(wire.stopped(sent, id)).toBe(true);
    expect(lastPeerConnection().closed).toBe(true);
    expect(hook.result.current.cards.read().find((t) => t.id === id)).toBeUndefined();
  });

  it('settles once however many ends reach it before a render', async () => {
    const onSettled = vi.fn();
    const mounted = mount({ onSettled });
    const { id, dc } = await acceptedSend(mounted, [file('a.txt')]);
    act(() => dc.open());
    await flush();
    act(() => {
      mounted.hook.result.current.cancel(id);
      mounted.hook.result.current.cancel(id);
    });
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('settles cancelled when the receiver cancels, over the link or over signaling', async () => {
    const mounted = mount();
    const { hook, sent, deliver } = mounted;
    const overLink = await acceptedSend(mounted, [file('a.txt')]);
    act(() => overLink.dc.open());
    await flush();
    act(() => overLink.dc.deliverControl({ t: 'cancel' }));

    const overSignaling = await acceptedSend(mounted, [file('b.txt')]);
    deliver(wire.stop(sent, overSignaling.id));

    const status = (id: string) => hook.result.current.cards.read().find((t) => t.id === id)?.status;
    expect(status(overLink.id)).toBe('cancelled');
    expect(status(overSignaling.id)).toBe('cancelled');
  });
});

describe('useFileTransfers: a push answers only to its own peer', () => {
  it('gives up on a sender that goes quiet mid-file, after 45 s without progress', async () => {
    const mounted = mount();
    const { hook, sent, offer } = mounted;
    await offer({ transferId: 't1', name: 'a.txt', size: 8 });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    const dc = await openReceive(mounted, 't1');
    dc.deliver(new Uint8Array(4).buffer);
    await flush();
    await advance(44_000);
    expect(hook.result.current.cards.read()[0].status).toBe('transferring');

    await advance(2_000);
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'error', error: 'Alice did not respond' });
    expect(bridge.abortSave).toHaveBeenCalledWith('t1');
    expect(wire.stopped(sent, 't1')).toBe(true);
  });

  it("lets only the offer's sender signal its link", async () => {
    const { hook, sent, deliver, offer } = mount();
    await offer({ transferId: 't1', name: 'a.txt', size: 3 });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    deliver({ ...wire.signal(sent, 't1', { type: 'offer', sdp: 'spoof' }), from: 'peer-x' });
    await flush();
    expect(FakePeerConnection.instances.every((pc) => pc.remoteDescription === null)).toBe(true);
    expect(wire.signals(sent, 't1')).toEqual([]);
  });

  it('serves an offer only to the one it was offered to', async () => {
    const { hook, deliver } = mount();
    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const id = hook.result.current.cards.read()[0].id;
    deliver({ ...wire.accept(id), from: 'peer-x' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(hook.result.current.cards.read()[0].status).toBe('awaiting-accept');
  });

  it("ends nothing on a cancel from anyone but the push's own peer", async () => {
    const mounted = mount();
    const { hook, sent, deliver, offer } = mounted;
    const stranger = (msg: Msg): void => deliver({ ...msg, from: 'peer-x' });

    await offer({ transferId: 'queued', name: 'a.txt', size: 3 });
    stranger(wire.withdraw('queued'));
    const queued = hook.result.current.incomingOffer?.transferId;
    act(() => hook.result.current.declineIncoming());

    await offer({ transferId: 'running', name: 'a.txt', size: 8 });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    const dc = await openReceive(mounted, 'running');
    dc.deliver(new Uint8Array(4).buffer);
    await flush();
    stranger(wire.stop(sent, 'running'));

    act(() => hook.result.current.sendFilesTo(PEER.userId, [file('a.txt')]));
    const waiting = hook.result.current.cards.read().at(-1)?.id as string;
    stranger(wire.decline(waiting));
    stranger(wire.withdraw(waiting));

    const sending = await acceptedSend(mounted, [file('b.txt')]);
    act(() => sending.dc.open());
    await flush();
    stranger(wire.stop(sent, sending.id));

    const status = (id: string) => hook.result.current.cards.read().find((t) => t.id === id)?.status;
    expect({ queued, running: status('running'), waiting: status(waiting), sending: status(sending.id) }).toEqual({
      queued: 'queued',
      running: 'transferring',
      waiting: 'awaiting-accept',
      sending: 'finishing',
    });
  });
});
