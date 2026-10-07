// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';
import { resetPresence, writePresence } from './presence';
import { readToasts, resetToasts } from './toasts';
import type { RoomSend } from './rooms';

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

const stored = (): Room[] => readSetting('spaces')[0]!.rooms;
const sends: RoomSend[] = [];
let stop: () => void;

beforeEach(() => {
  resetPresence();
  resetToasts();
  writePresence((s) => ({ ...s, status: 'connected' }));
  current.resetCurrentRoom();
  writeSetting('spaces', [SPACE]);
  writeSetting('activeSpaceId', SPACE.id);
  sends.length = 0;
  stop = rooms.subscribeRoomSends((m) => sends.push(m));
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

describe('lockRoom', () => {
  it('sends set-room-lock only while connected', () => {
    rooms.lockRoom('general', true);
    expect(sends).toEqual([{ type: 'set-room-lock', room: 'general', locked: true }]);

    sends.length = 0;
    act(() => writePresence((s) => ({ ...s, status: 'reconnecting' })));
    rooms.lockRoom('general', false);
    expect(sends).toEqual([]);
  });
});
