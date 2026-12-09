// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from './peerBoxes';
import { resetPresence, writePresence } from './presence';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let room: typeof import('./currentRoom');
let writeSetting: typeof import('./settings').writeSetting;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  room = await import('./currentRoom');
  ({ writeSetting } = await import('./settings'));
});

const SPACE: SpaceInfo = {
  id: 'space-1',
  name: 'Lounge',
  rooms: [
    { id: 'general', label: 'General', icon: 'hash' },
    { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
    { id: 'duo', label: 'Duo', icon: 'hash', userLimit: 2 },
  ],
};

const inRoom = (userId: string, roomId: string | null): SeenSpacePresence => ({ peer: { id: `s-${userId}`, userId } as SeenPeer, roomId });

beforeEach(() => {
  resetPresence();
  room.resetCurrentRoom();
  writeSetting('spaces', [SPACE]);
  writeSetting('activeSpaceId', SPACE.id);
  writeSetting('compactMode', false);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('joinRoom', () => {
  it('enters a room and tells whoever follows the current room, once per change', () => {
    const heard = vi.fn();
    const stop = room.subscribeCurrentRoom(heard);

    expect(room.joinRoom('general')).toBeUndefined();
    room.joinRoom('general');
    room.leaveRoom();

    expect(room.readCurrentRoom()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });

  it('refuses a locked room, keeping us where we were, unless we own the Space', () => {
    room.joinRoom('general');
    act(() => writePresence((s) => ({ ...s, lockedRooms: ['gaming'] })));

    expect(room.joinRoom('gaming')).toBe('room-locked');
    expect(room.readCurrentRoom()).toBe('general');

    writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]);
    expect(room.joinRoom('gaming')).toBeUndefined();
    expect(room.readCurrentRoom()).toBe('gaming');
  });

  it('refuses a room at its cap, counting everyone in it but us', () => {
    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'duo'), inRoom('b', 'duo')] })));
    expect(room.joinRoom('duo')).toBe('room-full');

    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'duo'), inRoom('me', 'duo')] })));
    expect(room.joinRoom('duo')).toBeUndefined();
  });
});

describe('clickRoom', () => {
  it('joins a room, and leaves it on a click once the double-click has passed', () => {
    vi.useFakeTimers();
    room.clickRoom('general');
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBe('general');

    vi.advanceTimersByTime(600);
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  it('leaves on a click in the dock too', () => {
    vi.useFakeTimers();
    writeSetting('compactMode', true);
    room.clickRoom('general');
    vi.advanceTimersByTime(600);
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  it('does nothing without a Space', () => {
    writeSetting('activeSpaceId', null);
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  // A room entered after the server refused us opens the mic with nobody to hear it.
  it('does nothing once the server has refused the connection', () => {
    act(() => writePresence((s) => ({ ...s, status: 'kicked' })));
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  it('does nothing while retries have slowed, since each failed one leaves the room', () => {
    act(() => writePresence((s) => ({ ...s, status: 'error', error: 'Lost connection to the signaling server. Retrying…' })));
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  it('ignores a join that would never link, but still lets us leave our own room', () => {
    const base = { id: 'general', current: null, sinceJoinMs: 1000, hasSpace: true, refused: false };
    expect(room.decideRoomClick({ ...base, needsKey: true })).toBe('ignore');
    expect(room.decideRoomClick({ ...base, needsKey: false })).toBe('join');
    expect(room.decideRoomClick({ ...base, current: 'general', needsKey: true })).toBe('leave');
  });

  it('reports the refusal for the row to flash', () => {
    act(() => writePresence((s) => ({ ...s, lockedRooms: ['gaming'] })));
    expect(room.clickRoom('gaming')).toBe('room-locked');
  });
});
