// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Peer } from '@chickadee/shared';
import { newSpaceKey } from '../lib/chatCrypto';

const ME = 'user-me';
const SPACE = 'space-1';
const KEY = newSpaceKey();

let cipher: typeof import('../lib/spaceCipher');
let settings: typeof import('../lib/settings');
let room: typeof import('../lib/currentRoom');
let presence: typeof import('../lib/presence');
let usePersonActions: typeof import('./usePersonActions').usePersonActions;
/** The target's own client: its own copy of the module, so its own identity, apart from the one under test. */
let others: typeof import('../lib/chatCrypto');

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  settings = await import('../lib/settings');
  room = await import('../lib/currentRoom');
  cipher = await import('../lib/spaceCipher');
  presence = await import('../lib/presence');
  ({ usePersonActions } = await import('./usePersonActions'));
  vi.resetModules();
  others = await import('../lib/chatCrypto');
});

beforeEach(() => {
  settings.writeSettings({ activeSpaceId: SPACE, spaces: [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }], chatEnabled: true });
  room.resetCurrentRoom();
  room.joinRoom('room-1');
  presence.resetPresence();
});

const seatBob = async (over: Partial<Peer> = {}): Promise<void> => {
  const statusBox = await others.sealStatusBox(await others.spaceLineKey(KEY, SPACE), others.statusAad(SPACE, 'user-bob'), { status: 'online', customStatus: null });
  const peer = { id: 'peer-user-bob', userId: 'user-bob', displayName: 'Bob', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, SPACE, 'user-bob'), statusBox, ...over } as Peer;
  presence.writePresence((p) => ({ ...p, selfId: 'peer-me', spacePresence: [{ peer, roomId: 'room-1' }] }));
};

describe('usePersonActions', () => {
  it('stops offering Whisper when the target turns Chat off', async () => {
    await seatBob();
    await vi.waitFor(() => expect(cipher.whisperReach('user-bob')).toEqual({ reachable: true }));
    const { result } = renderHook(() => usePersonActions('user-bob', false));
    expect(result.current.whisper).toBe(true);
    await act(async () => {
      await seatBob({ whispersOff: true });
    });
    expect(result.current.whisper).toBe(false);
  });
});
