import { describe, expect, it } from 'vitest';
import { parseServerMessage, type Room, type ServerMessage, type SpaceInfo, type SpaceLedger, type SpaceRoom, type SpaceSnapshot, type SpaceSwitch } from '@chickadee/shared';
import { SPACE_CHAT_KEY } from './chatTypes';
import { decideSpaceEdit, decideSpaceSync, repinWithinHost, servedSnapshotPatch, type SpaceSyncContext } from './spaceSync';

// Identity-key shaped, as every owner is: the owner pin reads any other owner as one from before identity keys.
const ME = 'm'.repeat(43);
const THEM = 't'.repeat(43);
const SPACE = 'space-1';
/** Boxes stand in for what they seal: these tests never open one. */
const BOX = 'box-a';
const NEW_BOX = 'box-b';
const WIRE_ROOMS: Room[] = [{ id: 'general', box: BOX }];
const ROOMS: SpaceRoom[] = [{ id: 'general', box: BOX, label: 'General', icon: 'hash' }];
const HOME = 'wss://home.example';

const space = (over: Partial<SpaceInfo> = {}): SpaceInfo => ({
  id: SPACE,
  name: 'Lounge',
  rooms: [],
  ...over,
});

const ctx = (over: Partial<SpaceSyncContext> = {}): SpaceSyncContext => ({
  currentSpaceId: SPACE,
  currentRoomId: 'general',
  userId: ME,
  findSpace: (id) => (id === SPACE ? space() : undefined),
  seeded: false,
  home: HOME,
  endpoint: HOME,
  onBackupHost: false,
  ...over,
});

const welcome = (fields: Record<string, unknown>): ServerMessage =>
  ({ type: 'welcome', selfId: 's1', peers: [], rooms: [], ...fields }) as unknown as ServerMessage;

describe('space-renamed', () => {
  it("holds a new name box and marks it for opening, still showing the name it had", () => {
    const r = decideSpaceSync({ type: 'space-renamed', spaceId: SPACE, box: NEW_BOX }, ctx());
    expect(r.record).toEqual({ spaceId: SPACE, patch: { boxes: { name: NEW_BOX }, sealed: ['name'] } });
  });

  it('changes nothing for the box it already holds', () => {
    const held = ctx({ findSpace: () => space({ boxes: { name: BOX } }) });
    expect(decideSpaceSync({ type: 'space-renamed', spaceId: SPACE, box: BOX }, held).record).toEqual({ spaceId: SPACE, patch: {} });
  });

  it('ignores a rename for a Space this client has no record of', () => {
    const r = decideSpaceSync({ type: 'space-renamed', spaceId: 'other', box: NEW_BOX }, ctx());
    expect(r.record).toBeUndefined();
  });
});

describe('banner-state, space-ui-accent-state and space-note-state', () => {
  it('hold a new box and mark it, the picture unchanged until it opens', () => {
    const r = decideSpaceSync({ type: 'banner-state', spaceId: SPACE, box: NEW_BOX, updatedBy: 'them' }, ctx());
    expect(r.record?.patch).toEqual({ boxes: { bannerDataUrl: NEW_BOX }, sealed: ['bannerDataUrl'] });
    const note = decideSpaceSync({ type: 'space-note-state', spaceId: SPACE, box: NEW_BOX, updatedBy: 'them' }, ctx());
    expect(note.record?.patch).toEqual({ boxes: { note: NEW_BOX }, sealed: ['note'] });
  });

  it('clear at once on none, dropping any marker', () => {
    const marked = ctx({ findSpace: () => space({ uiAccentColor: '#00ff00', boxes: { uiAccentColor: BOX }, sealed: ['uiAccentColor'] }) });
    const r = decideSpaceSync({ type: 'space-ui-accent-state', spaceId: SPACE, box: null, updatedBy: 'them' }, marked);
    expect(r.record?.patch).toEqual({ boxes: { uiAccentColor: null }, sealed: undefined, uiAccentColor: null });
  });
});

describe('owner-state', () => {
  const ownerState = (ownerId: string | null, spaceId = SPACE): ServerMessage =>
    ({ type: 'owner-state', spaceId, ownerId });

  it('records the owner and cues a real transfer-in', () => {
    const r = decideSpaceSync(ownerState(ME), ctx({ findSpace: () => space({ ownerId: 'someone-else' }) }));
    expect(r.record).toEqual({ spaceId: SPACE, patch: { ownerId: ME } });
    expect(r.cue).toBe('ownership');
  });

  it('stays silent when our own claim is merely confirming', () => {
    const r = decideSpaceSync(ownerState(ME), ctx({ findSpace: () => space({ ownerId: ME }) }));
    expect(r.cue).toBeUndefined();
    expect(r.record).toEqual({ spaceId: SPACE, patch: {} });
  });

  it('stays silent when somebody else becomes owner', () => {
    const r = decideSpaceSync(ownerState('them'), ctx());
    expect(r.cue).toBeUndefined();
  });

  it('seeds moderation once the connection confirms us as owner', () => {
    expect(decideSpaceSync(ownerState(ME), ctx()).seed).toBe(true);
  });

  it('does not seed twice on one connection', () => {
    expect(decideSpaceSync(ownerState(ME), ctx({ seeded: true })).seed).toBeUndefined();
  });

  it('neither records nor seeds for a Space we are not connected to', () => {
    expect(decideSpaceSync(ownerState(ME, 'other'), ctx({ findSpace: () => space({ id: 'other' }) }))).toEqual({});
  });
});

describe('kicked', () => {
  it('returns to the lobby with a notice on a room kick', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'room', reason: 'kicked' }, ctx());
    expect(r.cue).toBe('kicked');
    expect(r.roomKickNotice).toBeTruthy();
  });

  it('says the room was deleted, with the cue, when that is why we are out', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'room', room: 'gaming', reason: 'room-deleted' }, ctx({ currentRoomId: 'gaming' }));
    expect(r).toEqual({ cue: 'kicked', roomKickNotice: 'This room was deleted.' });
  });

  it('explains a refused entry without the moderation cue, since nobody acted on us', () => {
    const inDuo = ctx({ currentRoomId: 'duo' });
    expect(decideSpaceSync({ type: 'kicked', scope: 'room', room: 'duo', reason: 'room-full' }, inDuo)).toEqual({
      roomKickNotice: 'That room is full.',
    });
    expect(decideSpaceSync({ type: 'kicked', scope: 'room', room: 'duo', reason: 'room-locked' }, inDuo)).toEqual({
      roomKickNotice: 'That room is locked.',
    });
  });

  // Clicked 'duo', then 'general' before duo's refusal landed: the server refused duo, then admitted us to general.
  it('takes a refusal of a room we have since switched away from as a kick out of the room we are in now', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'room', room: 'duo', reason: 'room-full' }, ctx({ currentRoomId: 'general' }));
    expect(r.roomKickNotice).toBeUndefined();
  });
});

describe('scoping', () => {
  it('ignores moderation state and room lists for another Space', () => {
    const other = ctx({ currentSpaceId: 'other' });
    expect(decideSpaceSync({ type: 'ban-state', spaceId: SPACE, bannedUsers: [] }, other).record).toBeUndefined();
    expect(
      decideSpaceSync({ type: 'space-switch-state', spaceId: SPACE, name: 'locked', on: true }, other).record,
    ).toBeUndefined();
    expect(
      decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://a'] }, other).record,
    ).toBeUndefined();
    expect(decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: WIRE_ROOMS, rev: 1 }, other).record).toBeUndefined();
    expect(decideSpaceSync({ type: 'owner-state', spaceId: SPACE, ownerId: ME }, other)).toEqual({});
    expect(decideSpaceSync({ type: 'space-renamed', spaceId: SPACE, box: NEW_BOX }, other).record).toBeUndefined();
    expect(decideSpaceSync({ type: 'banner-state', spaceId: SPACE, box: NEW_BOX, updatedBy: 'them' }, other).record).toBeUndefined();
    expect(decideSpaceSync({ type: 'space-ui-accent-state', spaceId: SPACE, box: NEW_BOX, updatedBy: 'them' }, other).record).toBeUndefined();
  });

  it('cues a room lock only for the room we are actually in', () => {
    const lock = (room: string): ServerMessage => ({ type: 'room-lock-state', spaceId: SPACE, room, locked: true });
    expect(decideSpaceSync(lock('general'), ctx()).cue).toBe('locked');
    expect(decideSpaceSync(lock('other-room'), ctx()).cue).toBeUndefined();
  });

  it("persists each of the owner's Space switches, cueing only the lock", () => {
    const sw = (name: SpaceSwitch, on: boolean): ServerMessage => ({ type: 'space-switch-state', spaceId: SPACE, name, on });
    expect(decideSpaceSync(sw('locked', true), ctx())).toEqual({ record: { spaceId: SPACE, patch: { locked: true } }, cue: 'locked' });
    expect(decideSpaceSync(sw('locked', false), ctx()).cue).toBe('unlocked');
    expect(decideSpaceSync(sw('sharedFoldersOff', true), ctx())).toEqual({ record: { spaceId: SPACE, patch: { sharedFoldersOff: true } } });
    expect(decideSpaceSync(sw('spaceChatOff', false), ctx())).toEqual({ record: { spaceId: SPACE, patch: { spaceChatOff: false } } });
  });

  it('persists the fallback list every member carries', () => {
    const r = decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://b'] }, ctx());
    expect(r.record).toEqual({ spaceId: SPACE, patch: { fallbackSignalingUrls: ['wss://b'] } });
  });

  describe("a backup list from a server that is not the Space's own host", () => {
    const fp = (c: string) => `?fp=${c.repeat(43)}`;
    const A_LAN = `wss://192.168.2.5:28080/${fp('A')}`;
    const A_PUBLIC = `wss://203.0.113.7:28080/${fp('A')}`;
    const B1 = `wss://198.51.100.9:28080/${fp('B')}`;
    const B2 = `wss://192.168.2.9:28080/${fp('B')}`;
    const B3 = `wss://[2001:db8::9]:28080/${fp('B')}`;
    const C1 = 'wss://c.example';
    const onB = (held: string[]) => ctx({ home: A_LAN, endpoint: B1, findSpace: () => space({ customSignalingUrl: A_LAN, fallbackSignalingUrls: held }) });
    const backups = (urls: string[], c: SpaceSyncContext) => decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls }, c).record?.patch.fallbackSignalingUrls;

    it("takes the list whole from any address of the pinned host's PC", () => {
      expect(backups([B1], ctx({ home: A_LAN, endpoint: A_PUBLIC }))).toEqual([B1]);
    });

    it("changes only that server's own entries, in place, appending its new ones", () => {
      expect(backups([B2, 'wss://evil.example', B3], onB([A_PUBLIC, B1, C1]))).toEqual([A_PUBLIC, B2, C1, B3]);
    });

    it('drops only its own entries when it lists fewer, and never adds another host', () => {
      expect(backups([], onB([A_PUBLIC, B1, C1]))).toEqual([A_PUBLIC, C1]);
      expect(backups([A_LAN, C1, 'wss://evil.example'], onB([A_PUBLIC]))).toEqual([A_PUBLIC]);
    });

    it('never lets a backup claim a ws address by tagging it with its own fingerprint', () => {
      expect(backups([B1, `ws://203.0.113.50:28080/${fp('B')}`], onB([A_PUBLIC, B1]))).toEqual([A_PUBLIC, B1]);
    });

    it('applies the same rule to the list a fresh welcome carries', () => {
      expect(decideSpaceSync(welcome({ ownerId: 'them', fallbackSignalingUrls: [B2, 'wss://evil.example'] }), onB([A_PUBLIC, B1])).record?.patch.fallbackSignalingUrls).toEqual([A_PUBLIC, B2]);
    });

    it('keeps the list within MAX_SPACE_FALLBACKS', () => {
      const others = Array.from({ length: 12 }, (_, i) => `wss://h${i}.example`);
      expect(backups([B2], onB(others))).toEqual(others);
    });
  });

  describe("a backup list under the owner's ledger", () => {
    const fp = (c: string) => `?fp=${c.repeat(43)}`;
    const GRANTED = `wss://198.51.100.9:28080/${fp('B')}`;
    const UNGRANTED = `wss://198.51.100.10:28080/${fp('C')}`;
    const FIXED = 'wss://fixed.example';
    const ledger = (hosts: NonNullable<SpaceInfo['ledger']>['hosts']): SpaceInfo['ledger'] => ({ gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 'x' });
    const own = (hosts: NonNullable<SpaceInfo['ledger']>['hosts']) => ctx({ findSpace: () => space({ ledger: ledger(hosts) }) });
    const backups = (urls: string[], c: SpaceSyncContext) => decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls }, c).record?.patch.fallbackSignalingUrls;

    it('keeps only granted fingerprints and granted addresses', () => {
      expect(backups([GRANTED, UNGRANTED, FIXED, 'wss://other.example'], own([{ userId: THEM, fp: 'B'.repeat(43) }, { url: FIXED }]))).toEqual([GRANTED, FIXED]);
    });

    it('filters nothing while the ledger holds no hosts', () => {
      expect(backups([GRANTED, UNGRANTED], own([]))).toEqual([GRANTED, UNGRANTED]);
    });
  });

  describe('the pin follows its own host', () => {
    const fp = (c: string) => `?fp=${c.repeat(43)}`;
    const PIN = `wss://192.168.2.5:28080/${fp('A')}`;
    const NOW = `wss://203.0.113.7:28080/${fp('A')}`;
    const FOREIGN = `wss://198.51.100.9:28080/${fp('B')}`;
    const on = (endpoint: string, over: Partial<SpaceInfo> = {}) =>
      ctx({ home: PIN, endpoint, findSpace: () => space({ customSignalingUrl: PIN, ...over }) });

    it('moves to the connected address when its own list drops the pin', () => {
      expect(decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: [NOW] }, on(NOW)).record?.patch.customSignalingUrl).toBe(NOW);
      expect(decideSpaceSync(welcome({ ownerId: 'them', fallbackSignalingUrls: [NOW] }), on(NOW)).record?.patch.customSignalingUrl).toBe(NOW);
    });

    it("never moves on another host's list", () => {
      const urls = [FOREIGN];
      expect(decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls }, on(FOREIGN)).record?.patch).not.toHaveProperty('customSignalingUrl');
      expect(decideSpaceSync(welcome({ fallbackSignalingUrls: urls }), on(FOREIGN)).record?.patch).not.toHaveProperty('customSignalingUrl');
    });

    it('never moves a Space hosted here, which has no pin', () => {
      const hosted = on(NOW, { customSignalingUrl: undefined, hosted: true });
      expect(decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: [NOW] }, hosted).record?.patch).not.toHaveProperty('customSignalingUrl');
    });
  });

  it("never moves a member's own pin when the owner's list arrives", () => {
    const r = decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://b'] }, ctx());
    expect(r.record?.patch).not.toHaveProperty('customSignalingUrl');
  });

  it('takes the room list the server holds for the Space we are connected to, merged onto ours', () => {
    const r = decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: WIRE_ROOMS, rev: 5 }, ctx({ findSpace: () => space({ rooms: ROOMS }) }));
    expect(r).toEqual({ record: { spaceId: SPACE, patch: { rooms: ROOMS, roomsRev: 5 } } });
  });

  it("keeps a room whose id is the Space chat's key, so that room's lines share the Space channel's log and AAD", () => {
    const msg = parseServerMessage(JSON.stringify({ type: 'rooms-updated', spaceId: SPACE, rooms: [{ id: SPACE_CHAT_KEY, box: 'QUJD'.repeat(12) }] }))!;
    const r = decideSpaceSync(msg, ctx());
    expect(r.record?.patch.rooms?.map((room) => room.id) ?? []).not.toContain(SPACE_CHAT_KEY);
  });
});

describe('welcome', () => {
  it('changes only the room list on an ordinary room switch, which omits every Space field', () => {
    expect(decideSpaceSync(welcome({ rooms: WIRE_ROOMS }), ctx({ findSpace: () => space({ rooms: ROOMS }) }))).toStrictEqual({
      record: { spaceId: SPACE, patch: { rooms: ROOMS, roomsRev: 0 } },
    });
  });

  it('keeps the recorded owner when the server has none, since erasing it offers the Space to anyone', () => {
    const r = decideSpaceSync(welcome({ ownerId: null }), ctx({ findSpace: () => space({ ownerId: 'them' }) }));
    expect(r.record?.patch).not.toHaveProperty('ownerId');
  });

  it('records the owner the server holds', () => {
    const r = decideSpaceSync(welcome({ ownerId: 'them' }), ctx());
    expect(r.record?.patch.ownerId).toBe('them');
    expect(r.seed).toBeUndefined();
  });

  it('picks up a rename we were offline for, as a box to open', () => {
    const r = decideSpaceSync(welcome({ spaceNameBox: NEW_BOX }), ctx());
    expect(r.record?.patch).toMatchObject({ boxes: { name: NEW_BOX }, sealed: ['name'] });
  });

  it('keeps our name when the server has no record of one', () => {
    expect(decideSpaceSync(welcome({}), ctx()).record?.patch).not.toHaveProperty('boxes');
  });

  it('patches only the Space switches the welcome carries a record of', () => {
    expect(decideSpaceSync(welcome({ spaceSwitches: { locked: true, sharedFoldersOff: false } }), ctx()).record?.patch).toStrictEqual({
      rooms: [],
      roomsRev: 0,
      locked: true,
      sharedFoldersOff: false,
    });
  });

  it('carries a banner box and an accent clear through together', () => {
    const r = decideSpaceSync(welcome({ bannerBox: NEW_BOX, uiAccentBox: null }), ctx({ findSpace: () => space({ uiAccentColor: '#ff6700', boxes: { uiAccentColor: BOX } }) }));
    expect(r.record?.patch).toMatchObject({ boxes: { bannerDataUrl: NEW_BOX, uiAccentColor: null }, sealed: ['bannerDataUrl'], uiAccentColor: null });
  });

  it("does not let a server with no copy of our banner clear one we have not sealed yet", () => {
    const unsealed = ctx({ findSpace: () => space({ bannerDataUrl: 'data:image/webp;base64,AAAA' }) });
    expect(decideSpaceSync(welcome({ bannerBox: null }), unsealed).record?.patch).toStrictEqual({ rooms: [], roomsRev: 0 });
  });

  it('seeds moderation when the welcome confirms us as owner', () => {
    expect(decideSpaceSync(welcome({ ownerId: ME }), ctx()).seed).toBe(true);
  });

  it('does nothing at all before a Space is joined', () => {
    expect(decideSpaceSync(welcome({ ownerId: ME }), ctx({ currentSpaceId: null }))).toEqual({});
  });
});

describe('welcome: owner edits made while away', () => {
  const pending = (over: Partial<SpaceInfo> = {}): SpaceSyncContext =>
    ctx({ findSpace: () => space({ name: 'Attic', boxes: { name: BOX }, pending: ['name'], ownerId: ME, ...over }) });

  it("pushes its box instead of taking the server's, and spends the marker", () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: 'box-server' }), pending());
    expect(r.send).toEqual([{ type: 'rename-space', spaceId: SPACE, box: BOX }]);
    // The whole bug: taking the server name too would revert the rename we are sending.
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0, pending: undefined });
  });

  it('holds the marker for the next fresh join while the edit is not sealed yet', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: 'box-server' }), pending({ boxes: undefined }));
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0, pending: ['name'] });
  });

  it('neither pushes nor clears it on a backup host, nor takes the server box over the held edit', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: 'box-server' }), { ...pending(), onBackupHost: true });
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0 });
  });

  it('drops it unsent when the server says somebody else owns the Space now', () => {
    // Signatures are the gate's to check (useSignaling), never this reducer's.
    const handOver = [{ gen: 1, ownerId: THEM, sig: 's'.repeat(86) }];
    const r = decideSpaceSync(welcome({ ownerId: THEM, ownerChain: handOver, spaceNameBox: 'box-server' }), pending());
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0, ownerId: THEM, ownerChain: handOver, pending: undefined, boxes: { name: 'box-server' }, sealed: ['name'] });
  });

  it('leaves it alone on an ordinary room switch', () => {
    // A room-switch welcome omits ownerId, so the marker must survive to the
    // next fresh join rather than being spent with nothing sent.
    expect(decideSpaceSync(welcome({}), pending())).toStrictEqual({ record: { spaceId: SPACE, patch: { rooms: [], roomsRev: 0 } } });
  });

  it("pushes a banner and accent set while away instead of taking the server's, a clear included", () => {
    const away = pending({ boxes: { name: BOX, bannerDataUrl: 'box-banner', uiAccentColor: null }, pending: ['bannerDataUrl', 'uiAccentColor'] });
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: BOX, bannerBox: 'box-old', uiAccentBox: 'box-old-accent' }), away);
    expect(r.send).toEqual([
      { type: 'set-banner', box: 'box-banner' },
      { type: 'set-space-ui-accent', box: null },
    ]);
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0, pending: undefined });
  });

  it('pushes nothing the server already holds, as it does after our join seeded it', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, bannerBox: 'box-banner' }), pending({ boxes: { bannerDataUrl: 'box-banner' }, pending: ['bannerDataUrl'] }));
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], roomsRev: 0, pending: undefined });
  });
});

describe('decideSpaceEdit', () => {
  const lounge = space({ ownerId: ME, boxes: { name: BOX } });
  const BANNER = 'data:image/webp;base64,AAAA';

  it('names a rename made while live to send once sealed, dropping the stale box, and leaves nothing pending', () => {
    expect(decideSpaceEdit(lounge, { name: 'Den' }, true)).toEqual({ patch: { name: 'Den', boxes: undefined, sealed: undefined }, send: ['name'] });
  });

  it('holds a rename made away from the Space for the next join, sending nothing', () => {
    expect(decideSpaceEdit(lounge, { name: 'Den' }, false)).toEqual({
      patch: { name: 'Den', boxes: undefined, sealed: undefined, pending: ['name'] },
      send: [],
    });
  });

  it('trims the name and compares it case-sensitively, so a capitalisation-only change is a rename', () => {
    expect(decideSpaceEdit(lounge, { name: '  lounge ' }, true).send).toEqual(['name']);
  });

  it('neither sends nor holds a name that did not change, and keeps its box', () => {
    expect(decideSpaceEdit(lounge, { name: ' Lounge ' }, false)).toEqual({ patch: { name: 'Lounge' }, send: [] });
    expect(decideSpaceEdit(lounge, { name: 'Lounge' }, true)).toEqual({ patch: { name: 'Lounge' }, send: [] });
  });

  it("saves this machine's connection settings and never sends them", () => {
    expect(decideSpaceEdit(lounge, { joinSecret: 'shh' }, true)).toEqual({
      patch: { joinSecret: 'shh' },
      send: [],
    });
  });

  it('sends a banner and accent set while live, a clear included, an unopened box of either outranked', () => {
    const marked = space({ bannerDataUrl: BANNER, boxes: { bannerDataUrl: BOX, name: BOX }, sealed: ['bannerDataUrl'] });
    expect(decideSpaceEdit(marked, { bannerDataUrl: null, uiAccentColor: '#00ff00' }, true)).toEqual({
      patch: { bannerDataUrl: null, uiAccentColor: '#00ff00', boxes: { name: BOX }, sealed: undefined },
      send: ['bannerDataUrl', 'uiAccentColor'],
    });
  });

  it("marks the owner's own note as seen, and a removed note's marker gone", () => {
    expect(decideSpaceEdit(lounge, { note: 'Fri 20:00' }, true).patch.noteSeen).toBe('Fri 20:00');
    const patch = decideSpaceEdit({ ...lounge, note: 'Fri 20:00', noteSeen: 'Fri 20:00' }, { note: null }, true).patch;
    expect(patch).toHaveProperty('noteSeen', undefined);
  });

  it('adds to what is already held, each field once', () => {
    const held = space({ name: 'Den', pending: ['name'] });
    expect(decideSpaceEdit(held, { bannerDataUrl: BANNER }, false).patch.pending).toEqual(['name', 'bannerDataUrl']);
    expect(decideSpaceEdit(held, { name: 'Cellar' }, false).patch.pending).toEqual(['name']);
  });

  it('neither sends nor holds a banner or accent that did not change', () => {
    const bannered = space({ bannerDataUrl: BANNER });
    expect(decideSpaceEdit(bannered, { bannerDataUrl: BANNER, uiAccentColor: null }, true).send).toEqual([]);
    expect(decideSpaceEdit(bannered, { bannerDataUrl: BANNER, uiAccentColor: null }, false).patch).not.toHaveProperty('pending');
  });
});

describe('repinWithinHost', () => {
  const fp = (c: string) => `?fp=${c.repeat(43)}`;
  const PIN = `wss://192.168.2.5:28080/${fp('A')}`;
  const OTHER = `wss://203.0.113.7:28080/${fp('A')}`;
  const FOREIGN = `wss://198.51.100.9:28080/${fp('B')}`;

  it('moves the pin to the connected address of its host when that host dropped the pin from its list', () => {
    expect(repinWithinHost(PIN, OTHER, [OTHER])).toBe(OTHER);
  });

  it('moves nothing for a pin without a fingerprint, another host, the pin itself, or a list that holds the pin or none of the host', () => {
    expect(repinWithinHost('wss://plain.example', 'wss://plain2.example', ['wss://plain2.example'])).toBeNull();
    expect(repinWithinHost(undefined, OTHER, [OTHER])).toBeNull();
    expect(repinWithinHost(PIN, FOREIGN, [FOREIGN])).toBeNull();
    expect(repinWithinHost(PIN, PIN, [OTHER])).toBeNull();
    expect(repinWithinHost(PIN, OTHER, [PIN, OTHER])).toBeNull();
    expect(repinWithinHost(PIN, OTHER, [FOREIGN])).toBeNull();
    expect(repinWithinHost(PIN, OTHER, [])).toBeNull();
  });
});

describe('servedSnapshotPatch', () => {
  const FP = 'F'.repeat(43);
  const MINE = { userId: ME, fp: FP };
  const THEIRS = { userId: THEM, fp: 'T'.repeat(43) };
  const ledger = (rev: number, hosts = [THEIRS, MINE]): SpaceLedger => ({ gen: 0, rev, hosts, bans: [], switches: {}, sig: 's' });
  const snap = (over: Partial<SpaceSnapshot> = {}): SpaceSnapshot => ({ id: SPACE, ownerId: ME, fallbackUrls: [HOME], rooms: WIRE_ROOMS, ...over });

  it('takes rooms and backups as primary, connected to the Space or not', () => {
    const record = space({ id: 'not-connected', ownerId: ME, hosted: true, rooms: ROOMS });
    expect(servedSnapshotPatch(record, snap({ id: 'not-connected' }), ME, FP)).toEqual({ rooms: ROOMS, fallbackSignalingUrls: [HOME] });
  });

  it('takes only the signed owner and ledger as a backup', () => {
    const record = space({ backupHost: true, ownerId: THEM, ledger: ledger(1) });
    expect(servedSnapshotPatch(record, snap({ ownerId: THEM, ledger: ledger(2) }), ME, FP)).toEqual({ ledger: ledger(2) });
  });

  it('writes nothing for a snapshot the record already holds', () => {
    const record = space({ ownerId: ME, hosted: true, fallbackSignalingUrls: [HOME], rooms: ROOMS });
    expect(servedSnapshotPatch(record, snap(), ME, FP)).toBeNull();
  });
});
