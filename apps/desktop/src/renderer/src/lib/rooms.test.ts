// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ROOMS, type SpaceRoom, type SpaceInfo } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from './peerBoxes';
import { resetPresence, writePresence } from './presence';
import { readToasts, resetToasts } from './toasts';
import { subscribeOutbox, type OutboxMessage } from './outbox';
import { newSpaceKey } from './chatCrypto';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let rooms: typeof import('./rooms');
let current: typeof import('./currentRoom');
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  rooms = await import('./rooms');
  current = await import('./currentRoom');
  ({ readSetting, writeSetting } = await import('./settings'));
});

const SPACE: SpaceInfo = {
  id: 'space-1',
  name: 'Lounge',
  spaceKey: newSpaceKey(),
  rooms: [
    { id: 'general', label: 'General', icon: 'hash' },
    { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
  ],
};

const inRoom = (userId: string, roomId: string | null): SeenSpacePresence => ({ peer: { id: `s-${userId}`, userId } as SeenPeer, roomId });

const stored = (): SpaceRoom[] => readSetting('spaces')[0]!.rooms;
/** The list a send carries: every room's id and box, its label and icon only inside the box. */
const wire = (list: SpaceRoom[]) => list.map(({ id, box, userLimit, featuresOff, createdBy }) => ({ id, box, ...(createdBy ? { createdBy } : {}), ...(userLimit ? { userLimit } : {}), ...(featuresOff ? { featuresOff } : {}) }));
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
  it('adds a room under a random id, stamped as ours, and enters it once the server has it', async () => {
    expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' })).toBe(true);

    const room = stored().at(-1)!;
    expect(room).toMatchObject({ label: 'Raid Night', icon: 'sword', createdBy: 'me' });
    expect(room.id).toMatch(/^[a-z0-9]{10}$/);
    expect(current.readCurrentRoom()).toBeNull();
    await vi.waitFor(() => expect(current.readCurrentRoom()).toBe(room.id));
    expect(sends).toEqual([{ type: 'update-rooms', spaceId: 'space-1', rooms: wire(stored()), rev: 0 }]);
    expect(stored().every((r) => r.box)).toBe(true);
  });

  it('keeps a chosen limit and switched-off features on the room', async () => {
    rooms.createRoom({ label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'] });

    expect(stored().at(-1)).toMatchObject({ label: 'Quiet', icon: 'hash', userLimit: 4, featuresOff: ['chat'], createdBy: 'me' });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
  });

  it("gives a room named like another its own id, so creating the room we are in cannot leave it", async () => {
    current.joinRoom('general');

    rooms.createRoom({ label: 'General', icon: 'hash' });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(stored().map((r) => r.label)).toEqual(['General', 'Gaming', 'General']);
    expect(new Set(stored().map((r) => r.id)).size).toBe(3);
  });

  it('refuses a member a second room of their own, as the server would, with a toast, but never the owner', async () => {
    const mine: SpaceRoom = { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' };
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, mine] }]);
    expect(rooms.atRoomQuota()).toBe(true);

    expect(rooms.createRoom({ label: 'Another', icon: 'hash' })).toBe(false);
    expect(stored()).toHaveLength(3);
    expect(sends).toEqual([]);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_QUOTA_NOTICE]);

    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', rooms: [...SPACE.rooms, mine] }]);
    expect(rooms.atRoomQuota()).toBe(false);
    expect(rooms.createRoom({ label: 'Another', icon: 'hash' })).toBe(true);
    await vi.waitFor(() => expect(sends).toHaveLength(1));
  });

  it('asks before the dialog opens: mayCreateRoom toasts at the quota', () => {
    expect(rooms.mayCreateRoom()).toBe(true);
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' }] }]);
    expect(rooms.mayCreateRoom()).toBe(false);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_QUOTA_NOTICE]);
  });

  it('says the connection first, then the key, then the quota', () => {
    const mine: SpaceRoom = { id: 'mine', label: 'Mine', icon: 'hash', createdBy: 'me' };
    writeSetting('spaces', [{ ...SPACE, spaceKey: undefined, rooms: [...SPACE.rooms, mine] }]);
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    expect(rooms.mayCreateRoom()).toBe(false);
    writePresence((s) => ({ ...s, status: 'connected' }));
    expect(rooms.mayCreateRoom()).toBe(false);
    writeSetting('spaces', [{ ...SPACE, rooms: [...SPACE.rooms, mine] }]);
    expect(rooms.mayCreateRoom()).toBe(false);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_OFFLINE_NOTICE, rooms.ROOM_KEY_NOTICE, rooms.ROOM_QUOTA_NOTICE]);
  });

  // A room the server never got is one we would enter alone, mic open, until it says the room was deleted.
  it('refuses while not connected to the Space, with a toast, writing and entering nothing', () => {
    for (const status of ['reconnecting', 'error', 'kicked'] as const) {
      resetToasts();
      writePresence((s) => ({ ...s, status }));
      expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' }), status).toBe(false);
      expect(stored(), status).toHaveLength(2);
      expect(readToasts().map((t) => t.text), status).toEqual([rooms.ROOM_OFFLINE_NOTICE]);
    }
    expect(current.readCurrentRoom()).toBeNull();
    expect(sends).toEqual([]);
  });

  it('refuses on a PC backup host, where rooms change on the main host', async () => {
    writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]);
    writePresence((s) => ({ ...s, usingFallback: true, endpoint: `wss://192.168.2.5:1/?fp=${'A'.repeat(43)}` }));
    expect(rooms.mayCreateRoom()).toBe(false);
    expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' })).toBe(false);
    rooms.editRoom('general', { label: 'Lobby' });
    rooms.reorderRoom('gaming', 'general');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stored().map((r) => r.label)).toEqual(['General', 'Gaming']);
    expect(sends).toEqual([]);
    expect(readToasts().map((t) => t.text)).toContain(rooms.ROOM_BACKUP_NOTICE);
  });

  // Rooms reach the server only sealed, so one made without the key would stay ours alone.
  it('refuses without the Space key, in a Space others hold it for or one nobody does', () => {
    writeSetting('spaces', [{ ...SPACE, spaceKey: undefined }]);
    expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' })).toBe(false);
    expect(stored()).toHaveLength(2);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_KEY_NOTICE]);
  });

  it('enters only a room the server was sent, not one whose connection dropped first', async () => {
    rooms.createRoom({ label: 'Raid Night', icon: 'sword' });
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    await vi.waitFor(() => expect(stored().at(-1)!.box).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sends).toEqual([]);
    expect(current.readCurrentRoom()).toBeNull();
  });

  // The server's parse keeps the first MAX_ROOMS, drops the appended room, and refuses the entry as room-deleted.
  it('offers an owner already at MAX_ROOMS another room, which the server cuts from the list and then calls deleted', () => {
    const full: SpaceRoom[] = Array.from({ length: MAX_ROOMS }, (_, i) => ({ id: `room${i}`, label: `Room ${i}`, icon: 'hash' }));
    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', rooms: full }]);
    expect(rooms.mayCreateRoom()).toBe(false);
    expect(rooms.createRoom({ label: 'Raid Night', icon: 'sword' })).toBe(false);
    expect(stored()).toHaveLength(MAX_ROOMS);
    expect(readToasts().map((t) => t.text)).toEqual([rooms.ROOM_CAP_NOTICE]);
  });
});

describe('room list writes', () => {
  beforeEach(() => writeSetting('spaces', [{ ...SPACE, ownerId: 'me' }]));

  it('saves an edit and sends exactly one update-rooms while connected, once sealed again', async () => {
    rooms.editRoom('general', { label: 'Lobby' });

    expect(stored()[0]).toEqual({ id: 'general', label: 'Lobby', icon: 'hash' });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends).toEqual([{ type: 'update-rooms', spaceId: 'space-1', rooms: wire(stored()), rev: 0 }]);
    expect(stored()[0]!.box).toBeTruthy();
  });

  it('sends an edit built on the record\'s room-list revision and then holds the next one', async () => {
    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', roomsRev: 4 }]);
    rooms.editRoom('general', { label: 'Lobby' });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toMatchObject({ type: 'update-rooms', rev: 4 });
    expect(readSetting('spaces')[0]!.roomsRev).toBe(5);

    rooms.editRoom('gaming', { label: 'Arcade' });
    await vi.waitFor(() => expect(sends).toHaveLength(2));
    expect(sends[1]).toMatchObject({ type: 'update-rooms', rev: 5 });
    expect(readSetting('spaces')[0]!.roomsRev).toBe(6);
  });

  it("keeps every other room's box byte for byte, so the server reads no edit of a room not ours", async () => {
    await vi.waitFor(() => expect(stored().every((r) => r.box)).toBe(true));
    const gaming = stored()[1]!.box;
    rooms.editRoom('general', { label: 'Lobby' });
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    expect(stored()[1]!.box).toBe(gaming);
  });

  it('sends nothing for a room list it cannot seal, without the key', async () => {
    writeSetting('spaces', [{ ...SPACE, ownerId: 'me', spaceKey: undefined }]);
    rooms.editRoom('general', { label: 'Lobby' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stored()[0]!.label).toBe('Lobby');
    expect(sends).toEqual([]);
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

  it('turns a feature off and back on, its box untouched', async () => {
    rooms.setRoomFeature('general', 'chat', false);
    expect(stored()[0]!.featuresOff).toEqual(['chat']);

    rooms.setRoomFeature('general', 'chat', true);
    expect(stored()[0]!.featuresOff ?? []).toEqual([]);
    await vi.waitFor(() => expect(sends).toHaveLength(2));
  });

  it('deleting the current room leaves it; deleting another does not', async () => {
    current.joinRoom('general');
    rooms.deleteRoom('gaming');
    expect(current.readCurrentRoom()).toBe('general');
    expect(stored().map((r) => r.id)).toEqual(['general']);

    rooms.deleteRoom('general');
    expect(current.readCurrentRoom()).toBeNull();
    expect(stored()).toEqual([]);
    await vi.waitFor(() => expect(sends.at(-1)).toEqual({ type: 'update-rooms', spaceId: 'space-1', rooms: [], rev: 1 }));
  });

  it('keeps us in the current room when a backup host refuses its delete', () => {
    current.joinRoom('general');
    writePresence((p) => ({ ...p, usingFallback: true, endpoint: `wss://192.168.2.5:1/?fp=${'A'.repeat(43)}` }));
    rooms.deleteRoom('general');
    expect(current.readCurrentRoom()).toBe('general');
    expect(stored().map((r) => r.id)).toEqual(['general', 'gaming']);
  });

  it('reorders a room before another, or to the end', () => {
    rooms.reorderRoom('gaming', 'general');
    expect(stored().map((r) => r.id)).toEqual(['gaming', 'general']);

    rooms.reorderRoom('gaming', null);
    expect(stored().map((r) => r.id)).toEqual(['general', 'gaming']);
  });
});

describe('authority gates', () => {
  const theirs: SpaceRoom = { id: 'theirs', label: 'Theirs', icon: 'hash', createdBy: 'them' };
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
  const room: SpaceRoom = { id: 'r', label: 'R', icon: 'hash', createdBy: 'them' };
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
