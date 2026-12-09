// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { SeenPeer } from '../lib/peerBoxes';
import { newSpaceKey } from '../lib/chatCrypto';
import { newIdentity } from '../lib/testIdentity';

const [me, bobId] = await Promise.all([newIdentity(), newIdentity()]);
const ME = me.userId;
const BOB = bobId.userId;
const SPACE = 'space-1';
const KEY = newSpaceKey();

let cipher: typeof import('../lib/spaceCipher');
let settings: typeof import('../lib/settings');
let room: typeof import('../lib/currentRoom');
let presence: typeof import('../lib/presence');
let useWhisperCandidates: typeof import('./useWhisperCandidates').useWhisperCandidates;
/** The target's own client: its own copy of the module, so its own identity, apart from the one under test. */
let others: typeof import('../lib/chatCrypto');

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME, identitySeed: me.seed }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  settings = await import('../lib/settings');
  room = await import('../lib/currentRoom');
  cipher = await import('../lib/spaceCipher');
  presence = await import('../lib/presence');
  ({ useWhisperCandidates } = await import('./useWhisperCandidates'));
  vi.resetModules();
  others = await import('../lib/chatCrypto');
});

beforeEach(() => {
  settings.writeSettings({ activeSpaceId: SPACE, spaces: [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }], chatEnabled: true });
  room.resetCurrentRoom();
  room.joinRoom('room-1');
  presence.resetPresence();
});

const seatBob = async (over: Partial<SeenPeer> = {}): Promise<void> => {
  const peer = { id: 'peer-user-bob', userId: BOB, displayName: 'Bob', status: 'online', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, SPACE, bobId), ...over } as SeenPeer;
  presence.writePresence((p) => ({ ...p, selfId: 'peer-me', spacePresence: [{ peer, roomId: 'room-1' }] }));
};

describe('useWhisperCandidates', () => {
  // The USERS row and the user menu both read reach from here, so a flip must land without a verdict change.
  it('stops counting someone reachable when they turn whispers off', async () => {
    await seatBob();
    await vi.waitFor(() => expect(cipher.whisperReach(BOB)).toEqual({ reachable: true }));
    const { result } = renderHook(() => useWhisperCandidates('room-1', ME));
    const bob = () => result.current.find((c) => c.userId === BOB);
    expect(bob()?.reachable).toBe(true);
    await act(async () => {
      await seatBob({ whispersOff: true });
    });
    expect(bob()).toMatchObject({ reachable: false, unreachableReason: 'Whispers are off' });
  });
});
