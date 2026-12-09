// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';

let useRoomAuthority: typeof import('./useRoomAuthority').useRoomAuthority;
let useMayReorderRooms: typeof import('./useRoomAuthority').useMayReorderRooms;
let writeSetting: typeof import('../lib/settings').writeSetting;
let resetCurrentRoom: typeof import('../lib/currentRoom').resetCurrentRoom;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ useRoomAuthority, useMayReorderRooms } = await import('./useRoomAuthority'));
  ({ writeSetting } = await import('../lib/settings'));
  ({ resetCurrentRoom } = await import('../lib/currentRoom'));
});

const SPACE: SpaceInfo = {
  id: 'space-1',
  name: 'Lounge',
  ownerId: 'me',
  rooms: [
    { id: 'general', label: 'General', icon: 'hash' },
    { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
  ],
};

const inRoom = (userId: string, roomId: string | null, speaking = false): SeenSpacePresence => ({
  peer: { id: `s-${userId}`, userId, speaking } as unknown as SeenPeer,
  roomId,
});

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  writePresence((s) => ({ ...s, status: 'connected' }));
  writeSetting('spaces', [SPACE]);
  writeSetting('activeSpaceId', SPACE.id);
});
afterEach(cleanup);

describe('useRoomAuthority', () => {
  it('follows someone moving into the room', () => {
    const { result } = renderHook(() => useRoomAuthority('general'));
    expect(result.current).toMatchObject({ occupancy: 0, canLock: false, canManage: true });

    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general')] })));
    expect(result.current).toMatchObject({ occupancy: 1, canLock: true });

    act(() => writePresence((s) => ({ ...s, lockedRooms: ['general'] })));
    expect(result.current.locked).toBe(true);
  });

  it('does not re-render for a write that changes no selected value', () => {
    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general')] })));
    let renders = 0;
    renderHook(() => {
      renders++;
      return useRoomAuthority('general');
    });
    const before = renders;

    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general', true)] })));
    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general'), inRoom('b', 'gaming')] })));

    expect(renders).toBe(before);
  });
});

describe('useMayReorderRooms', () => {
  it('is the owner while connected', () => {
    const { result } = renderHook(() => useMayReorderRooms());
    expect(result.current).toBe(true);

    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    expect(result.current).toBe(false);
  });
});
