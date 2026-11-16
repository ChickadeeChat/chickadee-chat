// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { DoorOpen } from 'lucide-react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readToasts, resetToasts } from '../lib/toasts';
import type { BannedUser, NonMirrorMessage, Room, SpaceRoom, ServerMessage, SpaceInfo } from '@chickadee/shared';

const playCue = vi.fn((..._a: unknown[]) => true);
vi.mock('../lib/sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));

const ME = 'user-me';
const SPACE = 'space-1';
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAAA';
/** Boxes stand in for what they seal: nothing here holds a key, so none opens. */
const BANNER_BOX = 'box-banner';
const ACCENT_BOX = 'box-accent';
const NAME_BOX = 'box-name';
const BANNED: BannedUser[] = [{ userId: 'u-x', nameBox: 'QUJD'.repeat(12) }];
const ROOMS: SpaceRoom[] = [
  { id: 'general', label: 'General', icon: 'hash', box: 'box-general' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad', box: 'box-gaming' },
];
const WIRE_ROOMS: Room[] = ROOMS.map(({ id, box }) => ({ id, box: box! }));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useSpaceSync: typeof import('./useSpaceSync').useSpaceSync;
let readSetting: typeof import('../lib/settings').readSetting;
let writeSetting: typeof import('../lib/settings').writeSetting;
let spaceJoinFields: typeof import('../lib/spaceRecord').spaceJoinFields;
let joinRoom: typeof import('../lib/currentRoom').joinRoom;
let readCurrentRoom: typeof import('../lib/currentRoom').readCurrentRoom;
let resetCurrentRoom: typeof import('../lib/currentRoom').resetCurrentRoom;
let writePresence: typeof import('../lib/presence').writePresence;
const saveSettings = vi.fn();
// What endpointsFor falls back to when the bridge names no default server, as here.
const DEFAULT_SERVER = 'ws://localhost:8080';

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings } as unknown as typeof window.chickadee;
  ({ useSpaceSync } = await import('./useSpaceSync'));
  ({ readSetting, writeSetting } = await import('../lib/settings'));
  ({ spaceJoinFields } = await import('../lib/spaceRecord'));
  ({ joinRoom, readCurrentRoom, resetCurrentRoom } = await import('../lib/currentRoom'));
  ({ writePresence } = await import('../lib/presence'));
});

const listeners = new Set<(msg: ServerMessage) => void>();
const subscribe = (fn: (msg: ServerMessage) => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const send = vi.fn<(msg: NonMirrorMessage) => void>();

beforeEach(() => {
  listeners.clear();
  vi.clearAllMocks();
  resetCurrentRoom();
  resetToasts();
});

/**
 * The Space record's inbound path as the app runs it, over the real settings
 * store. Asserts on the persisted record and on what goes out, since those are
 * what the rest of the app reads.
 */
function mount(space: Partial<SpaceInfo> = {}, endpoint = DEFAULT_SERVER) {
  writeSetting('spaces', [{ id: SPACE, name: 'Lounge', rooms: [], ...space }, OTHER]);
  writePresence((prev) => ({ ...prev, endpoint }));
  saveSettings.mockClear();
  return renderHook(
    ({ connected }: { connected: boolean }) =>
      useSpaceSync({
        subscribe,
        send,
        currentSpaceId: SPACE,
        connected,
        userId: ME,
      }),
    { initialProps: { connected: true } },
  );
}

const emit = (msg: ServerMessage): void =>
  act(() => {
    for (const fn of listeners) fn(msg);
  });

const stored = (id = SPACE): SpaceInfo => readSetting('spaces').find((s) => s.id === id)!;
const sent = (type: string) => send.mock.calls.map(([m]) => m).filter((m) => m.type === type);

/** A fresh Space join carries the Space fields; a room switch omits every one of them. */
const welcome = (fields: Record<string, unknown> = {}): ServerMessage =>
  ({ type: 'welcome', selfId: 's1', peers: [], rooms: [], ...fields }) as unknown as ServerMessage;

describe('the Space record, as the wire reaches it', () => {
  it('takes every Space field a fresh welcome carries, together, the sealed ones as boxes to open', () => {
    mount();
    emit(
      welcome({
        ownerId: 'them',
        bannerBox: BANNER_BOX,
        uiAccentBox: ACCENT_BOX,
        spaceNameBox: NAME_BOX,
        spaceSwitches: { locked: true },
        bannedUsers: BANNED,
        fallbackSignalingUrls: ['wss://b'],
      }),
    );

    expect(stored()).toMatchObject({
      name: 'Lounge',
      boxes: { name: NAME_BOX, bannerDataUrl: BANNER_BOX, uiAccentColor: ACCENT_BOX },
      sealed: ['name', 'bannerDataUrl', 'uiAccentColor'],
      ownerId: 'them',
      locked: true,
      bannedUsers: BANNED,
      fallbackSignalingUrls: ['wss://b'],
    });
  });

  // Each save sends every Space's banner to main, which rewrites the file.
  it('saves a welcome that changes several fields once', () => {
    mount();
    emit(welcome({ ownerId: 'them', bannerBox: BANNER_BOX, uiAccentBox: ACCENT_BOX, spaceSwitches: { locked: true }, rooms: WIRE_ROOMS }));
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  it('saves nothing for a rejoin that repeats what the record holds', () => {
    mount({
      ownerId: 'them',
      bannerDataUrl: BANNER,
      uiAccentColor: null,
      boxes: { name: NAME_BOX, bannerDataUrl: BANNER_BOX, uiAccentColor: null },
      locked: false,
      bannedUsers: [],
      fallbackSignalingUrls: [],
      rooms: ROOMS,
      roomsRev: 0,
    });
    emit(
      welcome({
        ownerId: 'them',
        spaceNameBox: NAME_BOX,
        bannerBox: BANNER_BOX,
        uiAccentBox: null,
        spaceSwitches: { locked: false },
        bannedUsers: [],
        fallbackSignalingUrls: [],
        rooms: WIRE_ROOMS.map((r) => ({ ...r })),
      }),
    );
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('takes the room list the server holds, from either welcome and from rooms-updated', () => {
    mount();

    emit(welcome({ ownerId: 'them', rooms: [WIRE_ROOMS[0]] }));
    expect(stored().rooms).toEqual([{ ...WIRE_ROOMS[0], label: 'Room 1', icon: expect.any(String), sealed: true }]);

    emit(welcome({ rooms: WIRE_ROOMS }));
    expect(stored().rooms.map((r) => [r.id, r.box])).toEqual(WIRE_ROOMS.map((r) => [r.id, r.box]));

    emit({ type: 'rooms-updated', spaceId: SPACE, rooms: [WIRE_ROOMS[1]], rev: 2 });
    expect(stored().rooms.map((r) => r.id)).toEqual(['gaming']);
    expect(stored().roomsRev).toBe(2);
  });

  it('leaves another Space\'s room list alone', () => {
    mount();
    emit({ type: 'rooms-updated', spaceId: OTHER.id, rooms: WIRE_ROOMS, rev: 2 });
    expect(stored(OTHER.id)).toEqual(OTHER);
    expect(stored().rooms).toEqual([]);
  });

  it('leaves the Space fields alone on a room switch', () => {
    mount({ ownerId: 'them', bannerDataUrl: BANNER, uiAccentColor: '#00ff00', boxes: { bannerDataUrl: BANNER_BOX }, locked: true, roomsRev: 0 });
    const before = stored();

    emit(welcome());

    expect(stored()).toEqual(before);
    expect(send).not.toHaveBeenCalled();
  });

  it('holds a rename as a box to open, keeping the connection this machine set', () => {
    mount({ customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' });

    emit({ type: 'space-renamed', spaceId: SPACE, box: NAME_BOX });

    expect(stored()).toMatchObject({ name: 'Lounge', boxes: { name: NAME_BOX }, sealed: ['name'], customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' });
  });

  it('ignores a rename for a Space this client has no record of', () => {
    mount();
    const before = readSetting('spaces');

    emit({ type: 'space-renamed', spaceId: 'nowhere', box: NAME_BOX });

    expect(readSetting('spaces')).toEqual(before);
  });

  it('records an owner-state, and cues a transfer to us', () => {
    mount({ ownerId: 'them' });

    emit({ type: 'owner-state', spaceId: SPACE, ownerId: ME });

    expect(stored().ownerId).toBe(ME);
    expect(playCue).toHaveBeenCalledWith('ownership');
  });

  it('keeps ban and lock state for the Space it is connected to only', () => {
    mount();

    emit({ type: 'ban-state', spaceId: OTHER.id, bannedUsers: BANNED });
    emit({ type: 'space-switch-state', spaceId: OTHER.id, name: 'locked', on: true });
    expect(stored(OTHER.id)).toEqual(OTHER);

    emit({ type: 'ban-state', spaceId: SPACE, bannedUsers: BANNED });
    emit({ type: 'space-switch-state', spaceId: SPACE, name: 'locked', on: true });
    expect(stored()).toMatchObject({ bannedUsers: BANNED, locked: true });
  });

  // A reconnect's join seeds a restarted server from these, so an owner handed
  // on, a banner changed or a room list edited must be in them by then.
  it('is what the next join carries, as soon as each message lands', () => {
    mount({ ownerId: 'them' });

    emit({ type: 'owner-state', spaceId: SPACE, ownerId: ME });
    emit({ type: 'banner-state', spaceId: SPACE, box: BANNER_BOX, updatedBy: ME });
    emit({ type: 'rooms-updated', spaceId: SPACE, rooms: WIRE_ROOMS, rev: 2 });

    expect(spaceJoinFields(SPACE)).toEqual({ rooms: WIRE_ROOMS, ownerId: ME, bannerBox: BANNER_BOX });
  });

  it("takes from a server that is not the pinned host's PC only its own backup entries", () => {
    const A_LAN = `wss://192.168.2.5:28080/?fp=${'A'.repeat(43)}`;
    const A_PUBLIC = `wss://203.0.113.7:28080/?fp=${'A'.repeat(43)}`;
    const B1 = `wss://198.51.100.9:28080/?fp=${'B'.repeat(43)}`;
    const B2 = `wss://192.168.2.9:28080/?fp=${'B'.repeat(43)}`;
    mount({ customSignalingUrl: A_LAN, fallbackSignalingUrls: [A_PUBLIC, B1] }, B1);

    emit(welcome({ ownerId: 'them', fallbackSignalingUrls: [B2, 'wss://evil.example'] }));
    expect(stored().fallbackSignalingUrls).toEqual([A_PUBLIC, B2]);

    act(() => writePresence((prev) => ({ ...prev, endpoint: A_PUBLIC })));
    emit({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://c.example'] });
    expect(stored().fallbackSignalingUrls).toEqual(['wss://c.example']);
  });

  it('returns to the lobby with a notice on a room kick', () => {
    mount();
    act(() => void joinRoom('general'));

    emit({ type: 'kicked', scope: 'room', reason: 'kicked' });

    expect(readCurrentRoom()).toBeNull();
    expect(readToasts().map((t) => [t.text, t.icon])).toEqual([['You were removed from the room.', DoorOpen]]);
  });
});

describe('an owner edit made away from the Space', () => {
  const PENDING: Partial<SpaceInfo> = { name: 'Attic', boxes: { name: 'box-attic' }, pending: ['name'], ownerId: ME };

  it('is pushed on a fresh welcome that names us owner, and the marker spent', () => {
    mount(PENDING);

    emit(welcome({ ownerId: ME, spaceNameBox: 'box-lounge' }));

    expect(sent('rename-space')).toEqual([{ type: 'rename-space', spaceId: SPACE, box: 'box-attic' }]);
    expect(stored().name).toBe('Attic');
    expect(stored()).not.toHaveProperty('pending');
  });

  it('is dropped unsent when the welcome names somebody else, taking their name to open', () => {
    mount(PENDING);

    emit(welcome({ ownerId: 'them', spaceNameBox: 'box-basement' }));

    expect(sent('rename-space')).toEqual([]);
    expect(stored()).toMatchObject({ boxes: { name: 'box-basement' }, sealed: ['name'] });
    expect(stored()).not.toHaveProperty('pending');
  });

  it('waits out a room switch for the next fresh welcome', () => {
    mount(PENDING);

    emit(welcome());

    expect(send).not.toHaveBeenCalled();
    expect(stored().pending).toEqual(['name']);
  });

  it('pushes a banner on the next fresh welcome, and keeps it', () => {
    mount({ ownerId: ME, bannerDataUrl: BANNER, boxes: { bannerDataUrl: BANNER_BOX }, pending: ['bannerDataUrl'] });

    emit(welcome({ ownerId: ME, bannerBox: 'box-old' }));

    expect(sent('set-banner')).toEqual([{ type: 'set-banner', box: BANNER_BOX }]);
    expect(stored().bannerDataUrl).toBe(BANNER);
    expect(stored()).not.toHaveProperty('pending');
  });
});

describe('the moderation seed', () => {
  it('goes out once per connection, from the record, and again after a reconnect', () => {
    const view = mount({ ownerId: ME, boxes: { name: NAME_BOX }, bannedUsers: BANNED, locked: true, fallbackSignalingUrls: ['wss://b'] });

    emit(welcome({ ownerId: ME }));
    emit({ type: 'owner-state', spaceId: SPACE, ownerId: ME });

    expect(sent('seed-moderation')).toEqual([
      {
        type: 'seed-moderation',
        bannedUsers: BANNED,
        switches: { locked: true, sharedFoldersOff: false, spaceChatOff: false },
        fallbackUrls: ['wss://b'],
        spaceNameBox: NAME_BOX,
      },
    ]);

    view.rerender({ connected: false });
    view.rerender({ connected: true });
    emit(welcome({ ownerId: ME }));

    expect(sent('seed-moderation')).toHaveLength(2);
  });

  it("restores a restarted server from the record, which a welcome without the server's records leaves alone", () => {
    mount({ ownerId: ME, bannedUsers: BANNED, locked: true, fallbackSignalingUrls: ['wss://b'] });

    emit(welcome({ ownerId: ME }));

    expect(sent('seed-moderation')[0]).toMatchObject({ bannedUsers: BANNED, switches: { locked: true }, fallbackUrls: ['wss://b'] });
    expect(stored()).toMatchObject({ bannedUsers: BANNED, locked: true, fallbackSignalingUrls: ['wss://b'] });
  });
});
