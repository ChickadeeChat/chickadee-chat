// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Peer, ServerMessage, SpacePresence } from '@chickadee/shared';
import { FakeDataChannel, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import type { FileTransfersArgs } from './useFileTransfers';
import type { MessageListener } from './useSignaling';

vi.mock('../lib/sfx', () => ({ playCue: vi.fn(() => true) }));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useFileTransfers: typeof import('./useFileTransfers').useFileTransfers;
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
    fileTransfer: {
      releaseBatch: vi.fn(async () => undefined),
      authorizeAutoBatch: vi.fn(async () => 'D:/in'),
      freeSpace: vi.fn(async () => null),
    },
    sharedFolder,
  } as unknown as typeof window.chickadee;
  ({ useFileTransfers } = await import('./useFileTransfers'));
  ({ writeSetting } = await import('../lib/settings'));
});

let restoreRtc: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  for (const fn of Object.values(sharedFolder)) fn.mockReset();
  sharedFolder.catalog.mockResolvedValue(null);
  writeSetting('sharedFolderSpaces', { 'space-1': 'everyone' });
  writeSetting('trustedFolderViewers', []);
  writeSetting('transferLimitScope', 'room');
  writeSetting('downloadLimitMbps', 25);
});
afterEach(() => {
  restoreRtc();
  vi.useRealTimers();
});

const PEERS = Array.from({ length: 11 }, (_, i) => ({ id: `peer-${i}`, userId: `user-${i}`, displayName: `P${i}` }) as Peer);
const PRESENCE = PEERS.map((peer) => ({ peer, roomId: null }) as SpacePresence);

function mount(initial: Partial<FileTransfersArgs> = {}) {
  let listener: MessageListener | null = null;
  const sent: ClientMessage[] = [];
  const hook = renderHook(
    (props: Partial<FileTransfersArgs>) =>
      useFileTransfers({
        spacePresence: PRESENCE,
        send: (m) => sent.push(m),
        subscribe: (l) => {
          listener = l;
          return () => {
            listener = null;
          };
        },
        iceServers: [],
        windowFocused: true,
        selfUserId: 'me',
        selfSessionId: 'self-session',
        currentSpaceId: 'space-1',
        sharingLive: true,
        spaceOff: false,
        ...props,
      }),
    { initialProps: initial },
  );
  const deliver = (from: string, msg: Record<string, unknown>): void => {
    act(() => listener?.({ from, ...msg } as unknown as ServerMessage));
  };
  const cancels = (requestId: string) =>
    sent.filter((m) => m.type === 'shared-folder-fetch-cancel' && m.requestId === requestId);
  return { hook, sent, deliver, cancels };
}

const download = (requestId: string) => ({
  type: 'shared-folder-fetch-request',
  requestId,
  files: [{ path: 'a.txt', size: 3 }],
});

const flush = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });

describe('shared folder hooks', () => {
  // App re-renders on every speaking change; these must not be rebuilt each time.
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
    deliver('peer-1', { type: 'shared-folder-fetch-request', requestId: 'c1' });
    await flush();
    expect(cancels('r1')).toEqual([{ type: 'shared-folder-fetch-cancel', to: 'peer-1', requestId: 'r1', reason: 'denied' }]);
    expect(cancels('c1')[0]).toMatchObject({ reason: 'denied' });
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(sharedFolder.catalog).not.toHaveBeenCalled();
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
    for (const [props, spaces] of [
      [{ sharingLive: false }, { 'space-1': 'everyone' }],
      [{ spaceOff: true }, { 'space-1': 'everyone' }],
      [{}, { 'space-2': 'everyone' }],
    ] as const) {
      writeSetting('sharedFolderSpaces', spaces);
      const { deliver, cancels, hook } = mount(props);
      deliver('peer-1', download('r1'));
      expect(cancels('r1')[0], JSON.stringify(props)).toMatchObject({ reason: 'off' });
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
    deliver('peer-5', { type: 'shared-folder-fetch-signal', requestId: 'r0', sdp: { type: 'answer', sdp: 'spoof' } });
    deliver('peer-5', { type: 'shared-folder-fetch-cancel', requestId: 'r0', reason: 'cancelled' });
    await flush();
    expect(pc.remoteDescription).toBeNull();
    expect(hook.result.current.transfers[0].status).not.toBe('cancelled');

    deliver('peer-0', { type: 'shared-folder-fetch-signal', requestId: 'r0', sdp: { type: 'answer', sdp: 'real' } });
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
    expect(hook.result.current.transfers.find((t) => t.id === 'r0')?.status).toBe('cancelled');
  });

  it("ends everything when the owner switches the Space's shared folders off", () => {
    const { deliver, cancels, hook } = mount();
    deliver('peer-0', download('r0'));
    hook.rerender({ spaceOff: true });
    expect(cancels('r0')[0]).toMatchObject({ reason: 'off' });
    expect(FakePeerConnection.instances[0].closed).toBe(true);
  });
});

describe('shared folder requester', () => {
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

    deliver('peer-2', { type: 'shared-folder-fetch-signal', requestId, sdp: { type: 'offer', sdp: 'spoof' } });
    deliver('peer-2', { type: 'shared-folder-fetch-cancel', requestId, reason: 'denied' });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(0);
    expect(result).toBeUndefined();

    deliver('peer-1', { type: 'shared-folder-fetch-signal', requestId, sdp: { type: 'offer', sdp: 'real' } });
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
    const request = sent.find((m) => m.type === 'shared-folder-fetch-request' && m.files !== undefined);
    expect(request).toMatchObject({ to: 'peer-1', files: [{ path: 'Mods/a.txt', size: 3 }] });
    const requestId = (request as Extract<ClientMessage, { type: 'shared-folder-fetch-request' }>).requestId;

    deliver('peer-1', { type: 'shared-folder-fetch-signal', requestId, sdp: { type: 'offer', sdp: 'x' } });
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
    hook.rerender({ spaceOff: true });
    await flush();
    expect(result).toEqual({ error: 'off' });
  });
});
