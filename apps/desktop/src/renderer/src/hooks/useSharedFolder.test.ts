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
import { useShareActivity } from './useShareActivity';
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

vi.mock('../lib/sfx', () => ({ playCue: vi.fn(() => true) }));
const { throttleUpload } = vi.hoisted(() => ({ throttleUpload: vi.fn(async () => {}) }));
const folder = vi.hoisted(() => ({ status: { state: 'ready' } as { state: string } | null }));
vi.mock('./useSharedFolderStatus', () => ({ useSharedFolderStatus: () => folder.status }));
vi.mock('../lib/transferLimits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/transferLimits')>()),
  throttleUpload,
}));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useFileTransfers: typeof import('./useFileTransfers').useFileTransfers;
let readFolderGrants: typeof import('../lib/folderGrants').readFolderGrants;
let writeSetting: typeof import('../lib/settings').writeSetting;

const sharedFolder = {
  catalog: vi.fn(),
  open: vi.fn(),
  read: vi.fn(),
  close: vi.fn(),
};

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'me' },
    saveSettings: vi.fn(),
    notifications: { show: vi.fn(), close: vi.fn(), onAction: () => () => {} },
    fileTransfer: {
      releaseBatch: vi.fn(async () => undefined),
      authorizeAutoBatch: vi.fn(async () => 'D:/in'),
      freeSpace: vi.fn(async () => null),
      beginAutoSave: vi.fn(),
      beginBatchFileSave: vi.fn(async (_batch: string, _file: string, name: string) => name),
      writeChunk: vi.fn(async () => undefined),
      endSave: vi.fn(),
      abortSave: vi.fn(),
    },
    sharedFolder,
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ useFileTransfers } = await import('./useFileTransfers'));
  ({ readFolderGrants } = await import('../lib/folderGrants'));
  ({ writeSetting } = await import('../lib/settings'));
});

let restoreRtc: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  for (const fn of Object.values(sharedFolder)) fn.mockReset();
  sharedFolder.catalog.mockResolvedValue(null);
  sharedFolder.close.mockResolvedValue(undefined);
  folder.status = { state: 'ready' };
  writeSetting('sharedFolderEnabled', true);
  writeSetting('activeSpaceId', 'space-1');
  writeSetting('spaces', [{ id: 'space-1', name: 'Den', signalingUrl: 'ws://x' }] as never);
  writeSetting('sharedFolderSpaces', { 'space-1': 'everyone' });
  writeSetting('trustedFolderViewers', []);
  writeSetting('transferLimitScope', 'room');
  writeSetting('downloadLimitMbps', 25);
});
const switchFoldersOff = () =>
  writeSetting('spaces', [{ id: 'space-1', name: 'Den', signalingUrl: 'ws://x', sharedFoldersOff: true }] as never);
afterEach(() => {
  cleanup();
  restoreRtc();
  vi.useRealTimers();
});

const PEERS = Array.from({ length: 11 }, (_, i) => ({ id: `peer-${i}`, userId: `user-${i}`, displayName: `P${i}`, status: 'online' }) as SeenPeer);
const PRESENCE = PEERS.map((peer) => ({ peer, roomId: null }) as SeenSpacePresence);

function mount(initial: Partial<FileTransfersArgs> = {}) {
  resetPresence();
  writePresence((s) => ({ ...s, status: 'connected', selfId: 'self-session', spacePresence: PRESENCE }));
  const listeners = new Set<MessageListener>();
  const sent: ClientMessage[] = [];
  const hook = renderHook(
    (props: Partial<FileTransfersArgs>) =>
      useFileTransfers({
        send: (m) => sent.push(m),
        subscribe: (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        iceServers: [],
        windowFocused: true,
        setMirror: () => {},
        ...props,
      }),
    { initialProps: initial },
  );
  const deliver = (from: string, msg: Record<string, unknown>): void => {
    act(() => listeners.forEach((l) => l({ from, ...msg } as unknown as ServerMessage)));
  };
  const cancels = (requestId: string) =>
    sent.filter((m) => m.type === 'shared-folder-fetch-cancel' && m.requestId === requestId);
  return { hook, sent, deliver, cancels };
}

const download = (requestId: string) => ({
  type: 'shared-folder-fetch-request',
  requestId,
  box: JSON.stringify({ files: [{ path: 'a.txt', size: 3 }] }),
});

const catalogRequest = (requestId: string, rev?: string) => ({
  type: 'shared-folder-fetch-request',
  requestId,
  box: JSON.stringify(rev === undefined ? {} : { rev }),
});

type FetchRequest = Extract<ClientMessage, { type: 'shared-folder-fetch-request' }>;
const body = (m: FetchRequest) => JSON.parse(m.box) as { files?: { path: string; size: number }[]; rev?: string };

const flush = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });

describe('shared folder hooks', () => {
  // App re-renders often; these must not be rebuilt each time.
  it('keep the same functions across renders', () => {
    const { hook } = mount();
    const first = hook.result.current;
    hook.rerender({ windowFocused: false });
    for (const name of ['loadCatalog', 'download', 'retry'] as const) {
      expect(hook.result.current[name], name).toBe(first[name]);
    }
  });
});

describe('shared folder host: who gets served', () => {
  it('denies a requester who is not a Trusted Folder Viewer, and never connects or reads the folder', async () => {
    writeSetting('sharedFolderSpaces', { 'space-1': 'trusted' });
    writeSetting('trustedFolderViewers', [{ userId: 'user-2', displayName: 'P2' }]);
    const { deliver, cancels } = mount();
    deliver('peer-1', download('r1'));
    deliver('peer-1', catalogRequest('c1'));
    await flush();
    expect(cancels('r1')).toEqual([{ type: 'shared-folder-fetch-cancel', to: 'peer-1', requestId: 'r1', reason: 'denied' }]);
    expect(cancels('c1')[0]).toMatchObject({ reason: 'denied' });
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(sharedFolder.catalog).not.toHaveBeenCalled();
  });

  it('answers a request whose box does not open with denied', () => {
    const { deliver, cancels } = mount();
    deliver('peer-1', { type: 'shared-folder-fetch-request', requestId: 'j1', box: 'junk' });
    expect(cancels('j1')).toEqual([{ type: 'shared-folder-fetch-cancel', to: 'peer-1', requestId: 'j1', reason: 'denied' }]);
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('serves a Trusted Folder Viewer', () => {
    writeSetting('sharedFolderSpaces', { 'space-1': 'trusted' });
    writeSetting('trustedFolderViewers', [{ userId: 'user-2', displayName: 'P2' }]);
    const { deliver, cancels } = mount();
    deliver('peer-2', download('r2'));
    expect(cancels('r2')).toEqual([]);
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it('answers off while sharing is not live, the Space is switched off, or the Space was never set', () => {
    for (const [name, setUp] of [
      ['not live', () => (folder.status = { state: 'error' })],
      ['switched off', switchFoldersOff],
      ['never set', () => writeSetting('sharedFolderSpaces', { 'space-2': 'everyone' })],
    ] as const) {
      folder.status = { state: 'ready' };
      writeSetting('sharedFolderSpaces', { 'space-1': 'everyone' });
      const { deliver, cancels, hook } = mount();
      act(() => {
        setUp();
      });
      hook.rerender({});
      deliver('peer-1', download('r1'));
      expect(cancels('r1')[0], name).toMatchObject({ reason: 'off' });
      hook.unmount();
    }
    expect(FakePeerConnection.instances).toHaveLength(0);
  });

  it('turns away a session it cannot place in the Space', () => {
    const { deliver, cancels } = mount();
    deliver('stranger', download('r1'));
    expect(cancels('r1')[0]).toMatchObject({ to: 'stranger', reason: 'busy' });
    expect(FakePeerConnection.instances).toHaveLength(0);
  });
});

describe('shared folder host: limits', () => {
  it('uploads two jobs at once, queues the third, and starts it when one ends', () => {
    const { deliver, cancels } = mount();
    for (const i of [0, 1, 2]) deliver(`peer-${i}`, download(`r${i}`));
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(cancels('r2')).toEqual([]);

    deliver('peer-0', { type: 'shared-folder-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    expect(FakePeerConnection.instances).toHaveLength(3);
  });

  it('holds one job per requester and a bounded queue', () => {
    const { deliver, cancels } = mount();
    deliver('peer-0', download('r0'));
    deliver('peer-0', download('again'));
    expect(cancels('again')[0]).toMatchObject({ reason: 'busy' });

    for (let i = 1; i <= 9; i += 1) deliver(`peer-${i}`, download(`r${i}`));
    for (let i = 1; i <= 9; i += 1) expect(cancels(`r${i}`), `r${i}`).toEqual([]);
    deliver('peer-10', download('r10'));
    expect(cancels('r10')[0]).toMatchObject({ reason: 'busy' });
    expect(FakePeerConnection.instances).toHaveLength(2);
  });

  it('ignores a signal or a cancel for a serve that comes from any other session', async () => {
    const { deliver, hook } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    const pc = FakePeerConnection.instances[0];
    deliver('peer-5', { type: 'shared-folder-fetch-signal', requestId: 'r0', box: JSON.stringify({ sdp: { type: 'answer', sdp: 'spoof' } }) });
    deliver('peer-5', { type: 'shared-folder-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(hook.result.current.cards.read()[0].status).not.toBe('cancelled');

    deliver('peer-0', { type: 'shared-folder-fetch-signal', requestId: 'r0', box: JSON.stringify({ sdp: { type: 'answer', sdp: 'real' } }) });
    await flush();
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'real' });
  });
});

describe('shared folder host: revocation', () => {
  it('ends a running download and a queued one the moment access is withdrawn', () => {
    const { deliver, cancels, hook } = mount();
    for (const i of [0, 1, 2]) deliver(`peer-${i}`, download(`r${i}`));
    act(() => {
      writeSetting('sharedFolderSpaces', { 'space-1': 'trusted' });
      writeSetting('trustedFolderViewers', [{ userId: 'user-1', displayName: 'P1' }]);
    });
    expect(cancels('r0')[0]).toMatchObject({ reason: 'denied' });
    expect(cancels('r2')[0]).toMatchObject({ reason: 'denied' });
    expect(cancels('r1')).toEqual([]);
    expect(FakePeerConnection.instances[0].closed).toBe(true);
    expect(FakePeerConnection.instances[1].closed).toBe(false);
    // The withdrawn queue entry must not take the freed slot.
    expect(FakePeerConnection.instances).toHaveLength(2);
    expect(hook.result.current.cards.read().find((t) => t.id === 'r0')?.status).toBe('cancelled');
  });

  it("ends everything when the owner switches the Space's shared folders off", () => {
    const { deliver, cancels } = mount();
    deliver('peer-0', download('r0'));
    act(switchFoldersOff);
    expect(cancels('r0')[0]).toMatchObject({ reason: 'off' });
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });
});

describe('shared folder requester', () => {
  it('browses a host once its notice arrives, until this client starts a new session', () => {
    const { deliver } = mount();
    expect(readFolderGrants().has('peer-1')).toBe(false);
    deliver('peer-1', { type: 'shared-folder-notice', shared: true });
    expect(readFolderGrants().has('peer-1')).toBe(true);
    deliver('server', { type: 'welcome', selfId: 'self-session-2', peers: [], rooms: [] });
    expect(readFolderGrants().has('peer-1')).toBe(false);
  });

  it('stops offering a folder whose host turned this client away', async () => {
    const { hook, deliver, sent } = mount();
    for (const from of ['peer-1', 'peer-2', 'peer-3']) deliver(from, { type: 'shared-folder-notice', shared: true });
    act(() => {
      void hook.result.current.loadCatalog('user-1');
      void hook.result.current.loadCatalog('user-3');
      hook.result.current.download('user-2', 'P2', [{ ref: { path: 'Mods/a.txt', size: 3 }, name: 'a.txt', relDir: 'Mods' }], 'Mods');
    });
    await flush();
    const requestTo = (to: string) =>
      (sent.find((m) => m.type === 'shared-folder-fetch-request' && m.to === to) as Extract<ClientMessage, { type: 'shared-folder-fetch-request' }>).requestId;
    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId: requestTo('peer-1'), reason: 'denied' });
    deliver('peer-2', { type: 'shared-folder-fetch-cancel', requestId: requestTo('peer-2'), reason: 'off' });
    deliver('peer-3', { type: 'shared-folder-fetch-cancel', requestId: requestTo('peer-3'), reason: 'busy' });
    await flush();
    expect(readFolderGrants().has('peer-1')).toBe(false);
    expect(readFolderGrants().has('peer-2')).toBe(false);
    expect(readFolderGrants().has('peer-3')).toBe(true);
  });

  it('accepts a catalog signal or cancel only from the host it asked', async () => {
    const { deliver, sent, hook } = mount();
    let result: unknown;
    act(() => {
      void hook.result.current.loadCatalog('user-1').then((r) => {
        result = r;
      });
    });
    const request = sent.find((m) => m.type === 'shared-folder-fetch-request');
    expect(request).toMatchObject({ to: 'peer-1' });
    const requestId = (request as Extract<ClientMessage, { type: 'shared-folder-fetch-request' }>).requestId;

    deliver('peer-2', { type: 'shared-folder-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'spoof' } }) });
    deliver('peer-2', { type: 'shared-folder-fetch-cancel', requestId, reason: 'denied' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(result).toBeUndefined();

    deliver('peer-1', { type: 'shared-folder-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'real' } }) });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);

    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId, reason: 'denied' });
    await flush();
    expect(result).toEqual({ error: 'denied' });
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });

  it('asks the host to keep a download under the download limit, and lifts it', async () => {
    writeSetting('transferLimitScope', 'always');
    writeSetting('downloadLimitMbps', 10);
    const { deliver, sent, hook } = mount();
    act(() =>
      hook.result.current.download('user-1', 'P1', [{ ref: { path: 'Mods/a.txt', size: 3 }, name: 'a.txt', relDir: 'Mods' }], 'Mods'),
    );
    await flush();
    const request = sent.find((m): m is FetchRequest => m.type === 'shared-folder-fetch-request' && body(m).files !== undefined) as FetchRequest;
    expect(request.to).toBe('peer-1');
    expect(body(request).files).toEqual([{ path: 'Mods/a.txt', size: 3 }]);
    const requestId = request.requestId;

    deliver('peer-1', { type: 'shared-folder-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'x' } }) });
    await flush();
    const dc = new FakeDataChannel(requestId);
    act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
    dc.open();
    act(() => writeSetting('downloadLimitMbps', 0));
    expect(dc.controls()).toEqual([
      { t: 'limit', bytesPerSec: 1_250_000 },
      { t: 'limit', bytesPerSec: null },
    ]);
  });

  it('reports a host who is not online without asking anyone', async () => {
    const { sent, hook } = mount();
    let result: unknown;
    act(() => {
      void hook.result.current.loadCatalog('nobody').then((r) => {
        result = r;
      });
    });
    await flush();
    expect(result).toEqual({ error: 'offline' });
    expect(sent).toEqual([]);
  });

  it('gives up on a catalog when the owner switches shared folders off', async () => {
    const { hook } = mount();
    let result: unknown;
    act(() => {
      void hook.result.current.loadCatalog('user-1').then((r) => {
        result = r;
      });
    });
    act(switchFoldersOff);
    await flush();
    expect(result).toEqual({ error: 'off' });
  });
});

describe('shared folder: what the pull lifecycle must keep', () => {
  // Main refuses a save id it still holds open, which is what a leaked save costs a retry.
  const openSaves = new Set<string>();
  const ft = () => window.chickadee.fileTransfer as unknown as Record<string, ReturnType<typeof vi.fn>>;
  beforeEach(() => {
    openSaves.clear();
    for (const fn of Object.values(ft())) fn.mockClear();
    ft().beginAutoSave.mockImplementation(async (id: string, name: string) => {
      if (openSaves.has(id)) return null;
      openSaves.add(id);
      return `D:/in/${name}`;
    });
    ft().endSave.mockImplementation(async (id: string) => {
      openSaves.delete(id);
      return 'D:/in/file';
    });
    ft().abortSave.mockImplementation(async (id: string) => {
      openSaves.delete(id);
    });
  });

  const downloads = (sent: ClientMessage[]) =>
    sent.filter((m): m is FetchRequest => m.type === 'shared-folder-fetch-request' && body(m).files !== undefined);
  const file = (path: string, size = 1, relDir = '') => ({
    ref: { path, size },
    name: path.slice(path.lastIndexOf('/') + 1),
    relDir,
  });

  /** Answers the host's offer and opens the channel it would have created. */
  async function connect(deliver: (from: string, msg: Record<string, unknown>) => void, from: string, requestId: string) {
    deliver(from, { type: 'shared-folder-fetch-signal', requestId, box: JSON.stringify({ sdp: { type: 'offer', sdp: 'x' } }) });
    await flush();
    const dc = new FakeDataChannel(requestId);
    act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
    dc.readyState = 'open';
    return dc;
  }

  it('serves a catalog over one link, and answers a repeat or an unchanged folder without one', async () => {
    sharedFolder.catalog.mockResolvedValue({ rev: '0123456789abcdef', bytes: new Uint8Array([1, 2, 3]) });
    const { deliver, cancels, sent } = mount();
    deliver('peer-1', catalogRequest('c1'));
    deliver('peer-1', catalogRequest('c2'));
    expect(cancels('c2')[0]).toMatchObject({ to: 'peer-1', reason: 'busy' });
    await flush();
    expect(sharedFolder.catalog).toHaveBeenCalledTimes(1);
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(sent).toContainEqual(expect.objectContaining({ type: 'shared-folder-fetch-signal', to: 'peer-1', requestId: 'c1' }));

    sharedFolder.catalog.mockResolvedValue({ rev: '0123456789abcdef', unchanged: true });
    deliver('peer-2', catalogRequest('c3', '0123456789abcdef'));
    await flush();
    expect(cancels('c3')[0]).toMatchObject({ to: 'peer-2', reason: 'unchanged' });
    expect(FakePeerConnection.instances).toHaveLength(1);
  });

  it("ends a download with the card its host's answer calls for", async () => {
    const { hook, deliver, sent } = mount();
    act(() => {
      for (const n of [1, 2, 3]) hook.result.current.download(`user-${n}`, `P${n}`, [file('a.txt', 3)], 'a.txt');
    });
    await flush();
    const [busy, denied, unavailable] = downloads(sent);
    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId: busy.requestId, reason: 'busy' });
    deliver('peer-2', { type: 'shared-folder-fetch-cancel', requestId: denied.requestId, reason: 'denied' });
    deliver('peer-3', { type: 'shared-folder-fetch-cancel', requestId: unavailable.requestId, reason: 'unavailable' });
    const card = (peerName: string) => hook.result.current.cards.read().find((t) => t.peerName === peerName);
    expect(card('P1')).toMatchObject({ status: 'error', error: "P1's folder is busy", canRetry: true });
    expect(card('P2')).toMatchObject({ status: 'error', error: 'No longer shared with you' });
    expect(card('P2')?.canRetry).toBeUndefined();
    expect(card('P3')).toMatchObject({ status: 'error', error: 'Not available right now', canRetry: true });
  });

  it("settles the host's upload card cancelled when its requester cancels", () => {
    const { hook, deliver } = mount();
    deliver('peer-0', download('r0'));
    expect(hook.result.current.cards.read().find((t) => t.id === 'r0')?.status).toBe('connecting');
    deliver('peer-0', { type: 'shared-folder-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    expect(hook.result.current.cards.read().find((t) => t.id === 'r0')?.status).toBe('cancelled');
  });

  it('ends the upload, not just its card, when the card is settled from anywhere', async () => {
    const { hook, deliver } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    act(() => hook.result.current.cancel('r0'));
    expect(hook.result.current.cards.read().find((t) => t.id === 'r0')).toBeUndefined();
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });

  it('logs an upload once in Recent downloads however many ends reach it before a render', async () => {
    const log = renderHook(() => useShareActivity());
    const logged = () => log.result.current.filter((e) => e.id === 'twice').length;
    const { hook, deliver } = mount();
    deliver('peer-0', download('twice'));
    await flush();
    act(() => {
      hook.result.current.cancel('twice');
      hook.result.current.cancel('twice');
    });
    expect(logged()).toBe(1);
  });

  it('turns away a request that reuses the id of a card still in the tray', async () => {
    const { hook, deliver, sent } = mount();
    deliver('peer-0', download('r1'));
    await flush();
    deliver('peer-0', { type: 'shared-folder-fetch-cancel', requestId: 'r1', reason: 'cancelled' });
    deliver('peer-0', download('r1'));
    await flush();
    const busy = sent.filter((m) => m.type === 'shared-folder-fetch-cancel' && m.requestId === 'r1' && m.reason === 'busy');
    expect(busy).toHaveLength(1);
    expect(hook.result.current.cards.read().filter((t) => t.id === 'r1')).toHaveLength(1);
    expect(FakePeerConnection.instances).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(hook.result.current.cards.read()).toEqual([]);
  });

  it("never lets a push's cancel end a shared-folder card", async () => {
    const { hook, deliver } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    deliver('peer-0', { type: 'file-cancel', transferId: 'r0' });
    expect(hook.result.current.cards.read().find((t) => t.id === 'r0')?.status).toBe('connecting');
    expect(FakePeerConnection.instances[0].closed).toBe(false);
  });

  it('pulls more than 256 files over two requests in turn, counting what the host skipped', async () => {
    const { hook, deliver, sent } = mount();
    const items = Array.from({ length: 257 }, (_, i) => file(`Mods/f${i}.txt`, 1, 'Mods'));
    act(() => hook.result.current.download('user-1', 'P1', items, 'Mods'));
    await flush();
    const [first] = downloads(sent);
    expect(body(first).files).toHaveLength(256);

    const dc1 = await connect(deliver, 'peer-1', first.requestId);
    dc1.deliverControl({ t: 'skip' });
    for (let i = 1; i < 256; i += 1) {
      dc1.deliver(new ArrayBuffer(1));
      dc1.deliverControl({ t: 'done' });
      await flush();
    }
    const [, second] = downloads(sent);
    expect(body(second).files).toEqual([{ path: 'Mods/f256.txt', size: 1 }]);

    const dc2 = await connect(deliver, 'peer-1', second.requestId);
    dc2.deliver(new ArrayBuffer(1));
    dc2.deliverControl({ t: 'done' });
    await flush();
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'done', skipped: 1 });
  });

  it('retries only what did not arrive, into the same folder', async () => {
    const { hook, deliver, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [0, 1, 2].map((i) => file(`Mods/f${i}.txt`, 1, 'Mods')), 'Mods'));
    await flush();
    const [first] = downloads(sent);
    const dc = await connect(deliver, 'peer-1', first.requestId);
    dc.deliver(new ArrayBuffer(1));
    dc.deliverControl({ t: 'done' });
    await flush();
    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId: first.requestId, reason: 'unavailable' });
    const job = hook.result.current.cards.read()[0];
    expect(job).toMatchObject({ status: 'error', canRetry: true });

    act(() => hook.result.current.retry(job.id));
    await flush();
    const [, second] = downloads(sent);
    expect(body(second).files).toEqual([
      { path: 'Mods/f1.txt', size: 1 },
      { path: 'Mods/f2.txt', size: 1 },
    ]);
    expect(ft().authorizeAutoBatch).toHaveBeenCalledTimes(1);
  });

  it('ends a download the destination has no room for, giving back what it claimed', async () => {
    ft().freeSpace.mockResolvedValueOnce(2);
    const { hook, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [file('a.txt', 3)], 'a.txt'));
    await flush();
    const job = hook.result.current.cards.read()[0];
    expect(job).toMatchObject({ status: 'error', error: 'Not enough disk space (3 B needed)' });
    expect(job.canRetry).toBeUndefined();
    expect(ft().abortSave).toHaveBeenCalledWith(job.id);
    expect(downloads(sent)).toEqual([]);
  });

  it('gives back a save granted after its download was cancelled', async () => {
    let grant: (path: string | null) => void = () => {};
    ft().beginAutoSave.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          grant = resolve;
        }),
    );
    const { hook, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [file('a.txt', 3)], 'a.txt'));
    const id = hook.result.current.cards.read()[0].id;
    act(() => hook.result.current.cancel(id));
    grant('D:/in/a.txt');
    await flush();
    expect(ft().abortSave).toHaveBeenCalledWith(id);
    expect(downloads(sent)).toEqual([]);
  });

  it('lets a single-file download declined before any link be retried', async () => {
    const { hook, deliver, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [file('a.txt', 3)], 'a.txt'));
    await flush();
    const [first] = downloads(sent);
    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId: first.requestId, reason: 'busy' });
    await flush();
    const job = hook.result.current.cards.read()[0];
    expect(job).toMatchObject({ status: 'error', canRetry: true });

    act(() => hook.result.current.retry(job.id));
    await flush();
    expect(downloads(sent)).toHaveLength(2);
    expect(hook.result.current.cards.read()[0].status).toBe('connecting');
  });

  it('gives up on a host that stops sending mid-file, retryably, after 45 s without progress', async () => {
    const advance = (ms: number): Promise<void> =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    const { hook, deliver, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [file('a.txt', 8)], 'a.txt'));
    await flush();
    const [first] = downloads(sent);
    const dc = await connect(deliver, 'peer-1', first.requestId);
    dc.deliver(new ArrayBuffer(4));
    await flush();
    await advance(44_000);
    expect(hook.result.current.cards.read()[0].status).toBe('transferring');

    await advance(2_000);
    expect(hook.result.current.cards.read()[0]).toMatchObject({ status: 'error', error: 'P1 did not respond', canRetry: true });
    expect(sent).toContainEqual({ type: 'shared-folder-fetch-cancel', to: 'peer-1', requestId: first.requestId, reason: 'cancelled' });
  });

  it("keeps a push's signal away from a shared-folder upload's link", async () => {
    const { deliver } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    const pc = FakePeerConnection.instances[0];
    deliver('peer-0', { type: 'file-fetch-signal', requestId: 'r0', box: JSON.stringify({ sdp: { type: 'answer', sdp: 'via file-fetch-signal' } }) });
    await flush();
    expect(pc.remoteDescription).toBeNull();
  });

  it('uploads a download under the upload cap', async () => {
    sharedFolder.open.mockResolvedValue('handle');
    sharedFolder.read.mockResolvedValue(new Uint8Array(3));
    const { deliver } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    FakePeerConnection.instances[0].channels[0].open();
    await flush();
    expect(throttleUpload).toHaveBeenCalledWith(3);
  });

  it('closes the shared-folder links it holds when it unmounts', async () => {
    const { deliver, hook } = mount();
    deliver('peer-0', download('r0'));
    await flush();
    hook.unmount();
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });

  it('cancels a download over its link and to its host', async () => {
    const { hook, deliver, sent } = mount();
    act(() => hook.result.current.download('user-1', 'P1', [file('a.txt', 3)], 'a.txt'));
    await flush();
    const [first] = downloads(sent);
    const dc = await connect(deliver, 'peer-1', first.requestId);
    act(() => hook.result.current.cancel(hook.result.current.cards.read()[0].id));
    expect(dc.controls()).toContainEqual({ t: 'cancel' });
    expect(sent).toContainEqual({ type: 'shared-folder-fetch-cancel', to: 'peer-1', requestId: first.requestId, reason: 'cancelled' });
    expect(hook.result.current.cards.read()).toHaveLength(0);
  });

  it('keeps its catalog when the host says the folder has not changed', async () => {
    const { hook, deliver, sent } = mount();
    const load = () => {
      let result: unknown;
      act(() => {
        void hook.result.current.loadCatalog('user-1').then((r) => {
          result = r;
        });
      });
      const [request] = sent.filter((m) => m.type === 'shared-folder-fetch-request').slice(-1);
      return { request: request as Extract<ClientMessage, { type: 'shared-folder-fetch-request' }>, result: () => result };
    };

    const first = load();
    const dc = await connect(deliver, 'peer-1', first.request.requestId);
    const text = JSON.stringify({ v: 1, rev: '0123456789abcdef', truncated: false, files: [['a.txt', 3, 1]] });
    dc.deliver(new TextEncoder().encode(text).buffer);
    dc.deliverControl({ t: 'done' });
    await flush();
    await flush();
    expect(first.result()).toMatchObject({ catalog: { rev: '0123456789abcdef' } });

    const second = load();
    expect(body(second.request).rev).toBe('0123456789abcdef');
    deliver('peer-1', { type: 'shared-folder-fetch-cancel', requestId: second.request.requestId, reason: 'unchanged' });
    await flush();
    expect(second.result()).toEqual(first.result());
  });
});
