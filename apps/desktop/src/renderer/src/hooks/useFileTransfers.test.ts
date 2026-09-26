// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Peer, ServerMessage, SpacePresence } from '@chickadee/shared';
import { FakeDataChannel, FakePeerConnection, installRtcFakes, lastPeerConnection } from '../webrtc/rtcFakes';
import { resetPresence, writePresence } from '../lib/presence';
import type { MessageListener } from './useSignaling';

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
};

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'me', autoAcceptEnabled: false, autoAcceptUsers: [] },
    saveSettings: vi.fn(),
    fileTransfer: bridge,
  } as unknown as typeof window.chickadee;
  ({ useFileTransfers } = await import('./useFileTransfers'));
  ({ writeSetting } = await import('../lib/settings'));
});

let restoreRtc: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  restoreRtc = installRtcFakes();
  for (const fn of Object.values(bridge)) fn.mockReset();
  bridge.beginBatchSave.mockResolvedValue('D:/in');
  bridge.beginBatchFileSave.mockImplementation(async (_batch: string, _file: string, name: string) => name);
  bridge.writeChunk.mockResolvedValue(undefined);
  bridge.endSave.mockResolvedValue('D:/in/file');
  bridge.releaseBatch.mockResolvedValue(undefined);
  writeSetting('transferLimitScope', 'room');
});
afterEach(() => {
  restoreRtc();
  vi.useRealTimers();
});

const PEER = { id: 'peer-a', userId: 'user-a', displayName: 'Alice' } as Peer;
const FILES = [
  { name: 'a.txt', size: 3 },
  { name: 'b.txt', size: 2 },
  { name: 'c.txt', size: 4 },
];

function mount() {
  resetPresence();
  writePresence((s) => ({ ...s, spacePresence: [{ peer: PEER, roomId: null } as SpacePresence] }));
  let listener: MessageListener | null = null;
  const sent: ClientMessage[] = [];
  const hook = renderHook(() =>
    useFileTransfers({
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
      sharingLive: false,
      spaceOff: false,
    }),
  );
  const deliver = (msg: Record<string, unknown>): void => {
    act(() => listener?.({ from: PEER.id, ...msg } as unknown as ServerMessage));
  };
  return { hook, sent, deliver };
}

const flush = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });

describe('useFileTransfers: a batch rides one link', () => {
  it('a sender streams every file of an accepted batch over a single connection', async () => {
    const { hook, sent, deliver } = mount();
    const files = FILES.map((f) => new File([new Uint8Array(f.size)], f.name));
    act(() => hook.result.current.sendFilesTo(PEER.userId, files));
    const offer = sent.find((m) => m.type === 'file-offer');
    expect(offer).toMatchObject({ files: FILES, size: 9 });
    const id = (offer as Extract<ClientMessage, { type: 'file-offer' }>).transferId;

    deliver({ type: 'file-answer', transferId: id, accept: true });
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);

    const dc = lastPeerConnection().channels[0] as FakeDataChannel;
    dc.open();
    for (let i = 0; i < files.length; i += 1) {
      await flush();
      expect(hook.result.current.transfers[0].fileIndex).toBe(i);
      dc.deliverControl({ t: 'ack-done' });
    }
    await flush();

    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(dc.controls().filter((c) => c.t === 'done')).toHaveLength(3);
    expect(hook.result.current.transfers[0]).toMatchObject({ status: 'done', bytesDone: 9 });
    expect(sent.filter((m) => m.type === 'file-signal').every((m) => 'transferId' in m && m.transferId === id)).toBe(true);
  });

  it('a receiver opens one link at accept and saves each file into the batch folder', async () => {
    const { hook, sent, deliver } = mount();
    deliver({ type: 'file-offer', transferId: 'batch-1', name: 'a.txt', size: 9, files: FILES });
    expect(hook.result.current.incomingOffer?.files).toHaveLength(3);

    act(() => hook.result.current.acceptIncoming());
    await flush();
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(sent).toContainEqual({ type: 'file-answer', to: PEER.id, transferId: 'batch-1', accept: true });

    const pc = lastPeerConnection();
    deliver({ type: 'file-signal', transferId: 'batch-1', sdp: { type: 'offer', sdp: 'x' } });
    await flush();
    expect(sent).toContainEqual(expect.objectContaining({ type: 'file-signal', transferId: 'batch-1' }));

    const dc = new FakeDataChannel('batch-1');
    act(() => pc.ondatachannel?.({ channel: dc }));
    dc.readyState = 'open';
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
    expect(hook.result.current.transfers[0]).toMatchObject({ status: 'done', canReveal: true });
    expect(bridge.releaseBatch).toHaveBeenCalledWith('batch-1');
  });

  it('a receiver asks the sender to keep under its download limit', async () => {
    writeSetting('transferLimitScope', 'always');
    const { hook, deliver } = mount();
    deliver({ type: 'file-offer', transferId: 'batch-2', name: 'a.txt', size: 9, files: FILES });
    act(() => hook.result.current.acceptIncoming());
    await flush();
    const dc = new FakeDataChannel('batch-2');
    act(() => lastPeerConnection().ondatachannel?.({ channel: dc }));
    dc.open();
    expect(dc.controls()).toEqual([{ t: 'limit', bytesPerSec: 3_125_000 }]);
  });
});
