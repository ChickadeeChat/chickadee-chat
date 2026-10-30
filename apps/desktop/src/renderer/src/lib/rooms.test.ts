// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from './peerBoxes';
import { resetPresence, writePresence } from './presence';
import { readToasts, resetToasts } from './toasts';
import { subscribeOutbox, type OutboxMessage } from './outbox';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let rooms: typeof import('./rooms');
let current: typeof import('./currentRoom');
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  rooms = await import('./rooms');
  current = await import('./currentRoom');
  ({ readSetting, writeSetting } = await import('./settings'));
});

const SPACE: SpaceInfo = {
  id: 'space-1',
  name: 'Lounge',
  rooms: [
    { id: 'general', label: 'General', icon: 'hash' },
    { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
  ],
};

const inRoom = (userId: string, roomId: string | null): SeenSpacePresence => ({ peer: { id: `s-${userId}`, userId } as SeenPeer, roomId });

const stored =(): Room[] => readSetting('spaces')[0]!.rooms;
const sends: OutboxMessage[] = [];
let stop: () => void;

beforeEach(() => {
  resetPresence();
  resetToasts();
  writePresence((s) => ({ ...s, status: 'connected' }));
  current.resetCurrentRoom();
  writeSetting('spaces', [SPACE]);
  writeSetting('activeSpaceId', SPACE.id);
  sends.length = 0;
  stop = subscribeOutbox((m) => sends.push(m));
});

afterEach(() => stop());

describe('createRoom', () => {
  it('adds a room named after its label, stamped as ours, and enters it', () => {
    expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' })).toBeUndefined();

    expect(Object.keys(stored().at(-1)!)).toEqual(['id', 'label', 'icon', 'createdBy']);
    expect(stored().at(-1)).toEqual({ id: 'raid-night', label: 'Raid Night', icon: 'sword', createdBy: 'me' });
    expect(current.readCurrentRoom()).toBe('raid-night');
  });

  it('keeps a chosen limit and switched-off features on the room', () => {
    rooms.createRoom({ label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'] });

    expect(stored().at(-1)).toEqual({ id: 'quiet', label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'], createdBy: 'me' });
  });

  it("refuses a name that is a room's already, so creating the room we are in cannot leave it", () => {
    current.joinRoom('general');

    expect(rooms.createRoom({ label: 'General!', icon: 'hash' })).toBe('taken');
    expect(stored()).toEqual(SPACE.rooms);
    expect(sends).toEqual([]);
    expect(current.readCurrentRoom()).toBe('general');
  });

  it('refuses a member a second room of their own, as the server would, with a toast, but never the owner', () => {
    const mine: Room = { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' };
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, mine] }]);
    expect(rooms.atRoomQuota()).toBe(true);

    expect(rooms.createRoom({ label: 'Another', icon: 'hash' })).toBe('quota');
    expect(stored()).toHaveLength(3);
    expect(sends).toEqual([]);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_QUOTA_NOTICE]);

    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', rooms: [...SPACE.rooms, mine] }]);
    expect(rooms.atRoomQuota()).toBe(false);
    expect(rooms.createRoom({ label: 'Another', icon: 'hash' })).toBeUndefined();
  });

  it('asks before the dialog opens: mayCreateRoom toasts at the quota', () => {
    expect(rooms.mayCreateRoom()).toBe(true);
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' }] }]);
    expect(rooms.mayCreateRoom()).toBe(false);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_QUOTA_NOTICE]);
  });
});

describe('room list writes', () => {
  beforeEach(() => writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]));

  it('saves an edit and sends exactly one update-rooms while connected', () => {
    rooms.editRoom('general', { label: 'Lobby' });

    expect(stored()[0]).toEqual({ id: 'general', label: 'Lobby', icon: 'hash' });
    expect(sends).toEqual([{ type: 'update-rooms', spaceId: 'space-1', rooms: stored() }]);
  });

  it('only saves an edit made while not connected: the server\'s list wins on the next join', () => {
    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    rooms.editRoom('general', { label: 'Lobby' });

    expect(stored()[0]!.label).toBe('Lobby');
    expect(sends).toEqual([]);
  });

  it('sends nothing for an edit that changes nothing', () => {
    rooms.editRoom('general', { label: 'General' });
    rooms.editRoom('nope', { label: 'X' });
    expect(sends).toEqual([]);
  });

  it('writes nothing without an active Space', () => {
    writeSetting('activeSpaceId', null);
    rooms.editRoom('general', { label: 'Lobby' });
    expect(stored()).toEqual(SPACE.rooms);
    expect(sends).toEqual([]);
  });

  it('turns a feature off and back on', () => {
    rooms.setRoomFeature('general', 'chat', false);
    expect(stored()[0]!.featuresOff).toEqual(['chat']);

    rooms.setRoomFeature('general', 'chat', true);
    expect(stored()[0]!.featuresOff ?? []).toEqual([]);
    expect(sends).toHaveLength(2);
  });

  it('deleting the current room leaves it; deleting another does not', () => {
    current.joinRoom('general');
    rooms.deleteRoom('gaming');
    expect(current.readCurrentRoom()).toBe('general');
    expect(stored().map((r) => r.id)).toEqual(['general']);

    rooms.deleteRoom('general');
    expect(current.readCurrentRoom()).toBeNull();
    expect(stored()).toEqual([]);
    expect(sends.at(-1)).toEqual({ type: 'update-rooms', spaceId: 'space-1', rooms: [] });
  });

  it('reorders a room before another, or to the end', () => {
    rooms.reorderRoom('gaming', 'general');
    expect(stored().map((r) => r.id)).toEqual(['gaming', 'general']);

    rooms.reorderRoom('gaming', null);
    expect(stored().map((r) => r.id)).toEqual(['general', 'gaming']);
  });
});

describe('authority gates', () => {
  const theirs: Room = { id: 'theirs', label: 'Theirs', icon: 'hash', createdBy: 'them' };
  beforeEach(() => writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, theirs] }]));

  it("writes and emits nothing for a member's edit, feature switch or delete of another's room", () => {
    rooms.editRoom('theirs', { label: 'Mine now' });
    rooms.setRoomFeature('theirs', 'chat', false);
    rooms.deleteRoom('theirs');
    expect(stored()).toEqual([...SPACE.rooms, theirs]);
    expect(sends).toEqual([]);
  });

  it('lets a member change a room they created', () => {
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, { ...theirs, createdBy: 'me' }] }]);
    rooms.editRoom('theirs', { label: 'Mine' });
    expect(stored().at(-1)!.label).toBe('Mine');
  });

  it('reorders only for the connected owner', () => {
    rooms.reorderRoom('gaming', 'general');
    expect(stored().map((r) => r.id)).toEqual(['general', 'gaming', 'theirs']);

    writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]);
    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    rooms.reorderRoom('gaming', 'general');
    expect(stored().map((r) => r.id)).toEqual(['general', 'gaming']);
    expect(sends).toEqual([]);
  });
});

describe('lockRoom', () => {
  beforeEach(() => writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]));

  it('sends set-room-lock for an occupied room, only while connected', () => {
    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general')] })));
    rooms.lockRoom('general', true);
    expect(sends).toEqual([{ type: 'set-room-lock', room: 'general', locked: true }]);

    sends.length = 0;
    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    rooms.lockRoom('general', false);
    expect(sends).toEqual([]);
  });

  it('emits nothing for an empty room', () => {
    rooms.lockRoom('general', true);
    expect(sends).toEqual([]);
  });
});

describe('roomAuthority', () => {
  const room: Room = { id: 'r', label: 'R', icon: 'hash', createdBy: 'them' };
  const ctx: import('./rooms').RoomAuthorityContext = {
    room,
    userId: 'me',
    isOwner: false,
    isModerator: false,
    connected: true,
    currentRoomId: null,
    othersInRoom: 0,
    locked: false,
  };
  const auth = (over: Partial<typeof ctx>) => rooms.roomAuthority('r', { ...ctx, ...over });

  it('offers a lock only when the room is occupied and we are connected', () => {
    expect(auth({ isOwner: true }).canLock).toBe(false);
    expect(auth({ isOwner: true, othersInRoom: 1 }).canLock).toBe(true);
    expect(auth({ isOwner: true, othersInRoom: 1, connected: false }).canLock).toBe(false);
  });

  it('lets a moderator lock only their own room, and the owner any occupied one', () => {
    expect(auth({ isModerator: true, othersInRoom: 1 }).canLock).toBe(false);
    expect(auth({ isModerator: true, currentRoomId: 'r' }).canLock).toBe(true);
    expect(auth({ isOwner: true, othersInRoom: 2 }).canLock).toBe(true);
    expect(auth({ othersInRoom: 2 }).canLock).toBe(false);
  });

  it('lets a member manage only a room they created, and the owner every room', () => {
    expect(auth({}).canManage).toBe(false);
    expect(auth({ room: { ...room, createdBy: 'me' } }).canManage).toBe(true);
    expect(auth({ isOwner: true }).canManage).toBe(true);
    expect(auth({ room: undefined, isOwner: true }).canManage).toBe(false);
  });

  it('counts us in the current room, and never an offline member', () => {
    expect(auth({ othersInRoom: 2, currentRoomId: 'r' }).occupancy).toBe(3);
    expect(auth({ othersInRoom: 2 }).occupancy).toBe(2);

    act(() => writePresence((s) => ({ ...s, spacePresence: [inRoom('a', 'general'), inRoom('b', null), inRoom('me', 'general')] })));
    expect(rooms.readRoomAuthority('general').occupancy).toBe(1);
    current.joinRoom('general');
    expect(rooms.readRoomAuthority('general').occupancy).toBe(2);
  });
});
