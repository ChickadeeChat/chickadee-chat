// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Peer, Room, SpaceInfo, SpacePresence } from '@chickadee/shared';
import { resetPresence, writePresence } from './presence';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let room: typeof import('./currentRoom');
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  room = await import('./currentRoom');
  ({ readSetting, writeSetting } = await import('./settings'));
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

const inRoom = (userId: string, roomId: string | null): SpacePresence => ({ peer: { id: `s-${userId}`, userId } as Peer, roomId });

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

  it('never leaves on a click in the dock', () => {
    vi.useFakeTimers();
    writeSetting('compactMode', true);
    room.clickRoom('general');
    vi.advanceTimersByTime(10_000);
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBe('general');
  });

  it('does nothing without a Space', () => {
    writeSetting('activeSpaceId', null);
    room.clickRoom('general');
    expect(room.readCurrentRoom()).toBeNull();
  });

  it('reports the refusal for the row to flash', () => {
    act(() => writePresence((s) => ({ ...s, lockedRooms: ['gaming'] })));
    expect(room.clickRoom('gaming')).toBe('room-locked');
  });
});

describe('createRoom', () => {
  /** useSpaces' editRooms, minus the send: builds on the list as the record holds it. */
  const editRooms = (change: (rooms: Room[]) => Room[]): void =>
    writeSetting('spaces', readSetting('spaces').map((s) => (s.id === SPACE.id ? { ...s, rooms: change(s.rooms) } : s)));

  it('adds a room named after its label, stamped as ours, and enters it', () => {
    expect(room.createRoom({ label: 'Raid Night', icon: 'sword' }, editRooms)).toBeUndefined();

    expect(Object.keys(readSetting('spaces')[0]!.rooms.at(-1)!)).toEqual(['id', 'label', 'icon', 'createdBy']);
    expect(readSetting('spaces')[0]!.rooms.at(-1)).toEqual({ id: 'raid-night', label: 'Raid Night', icon: 'sword', createdBy: 'me' });
    expect(room.readCurrentRoom()).toBe('raid-night');
  });

  it('keeps a chosen limit and switched-off features on the room', () => {
    room.createRoom({ label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'] }, editRooms);

    expect(readSetting('spaces')[0]!.rooms.at(-1)).toEqual({ id: 'quiet', label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'], createdBy: 'me' });
  });

  it("refuses a name that is a room's already, so creating the room we are in cannot leave it", () => {
    room.joinRoom('general');
    const edit = vi.fn();

    expect(room.createRoom({ label: 'General!', icon: 'hash' }, edit)).toBe('taken');
    expect(edit).not.toHaveBeenCalled();
    expect(room.readCurrentRoom()).toBe('general');
  });

  it('refuses a member a second room of their own, as the server would, but never the owner', () => {
    const mine: Room = { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' };
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, mine] }]);
    expect(room.atRoomQuota()).toBe(true);
    expect(room.createRoom({ label: 'Another', icon: 'hash' }, editRooms)).toBe('quota');

    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', rooms: [...SPACE.rooms, mine] }]);
    expect(room.atRoomQuota()).toBe(false);
  });
});
