import { describe, expect, it } from 'vitest';
import type { Room, ServerMessage, SpaceInfo, SpaceRoom, SpaceSwitch } from '@chickadee/shared';
import { decideSpaceEdit, decideSpaceSync, mergeRooms, type SpaceSyncContext } from './spaceSync';

const ME = 'user-me';
const SPACE = 'space-1';
/** Boxes stand in for what they seal: these tests never open one. */
const BOX = 'box-a';
const NEW_BOX = 'box-b';
const WIRE_ROOMS: Room[] = [{ id: 'general', box: BOX }];
const ROOMS: SpaceRoom[] = [{ id: 'general', box: BOX, label: 'General', icon: 'hash' }];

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

describe('banner-state and space-ui-accent-state', () => {
  it('hold a new box and mark it, the picture unchanged until it opens', () => {
    const r = decideSpaceSync({ type: 'banner-state', spaceId: SPACE, box: NEW_BOX, updatedBy: 'them' }, ctx());
    expect(r.record?.patch).toEqual({ boxes: { bannerDataUrl: NEW_BOX }, sealed: ['bannerDataUrl'] });
  });

  it('clear at once on none, dropping any marker', () => {
    const marked = ctx({ findSpace: () => space({ uiAccentColor: '#00ff00', boxes: { uiAccentColor: BOX }, sealed: ['uiAccentColor'] }) });
    const r = decideSpaceSync({ type: 'space-ui-accent-state', spaceId: SPACE, box: null, updatedBy: 'them' }, marked);
    expect(r.record?.patch).toEqual({ boxes: { uiAccentColor: null }, sealed: undefined, uiAccentColor: null });
  });
});

describe('mergeRooms', () => {
  it("keeps what a room opened to while its box is ours, and marks a changed box, showing our label meanwhile", () => {
    const held: SpaceRoom[] = [
      { id: 'general', box: BOX, label: 'General', icon: 'hash' },
      { id: 'gaming', box: BOX, label: 'Gaming', icon: 'dice' },
    ];
    expect(mergeRooms(held, [{ id: 'general', box: BOX, userLimit: 4 }, { id: 'gaming', box: NEW_BOX }])).toEqual([
      { id: 'general', box: BOX, userLimit: 4, label: 'General', icon: 'hash' },
      { id: 'gaming', box: NEW_BOX, label: 'Gaming', icon: 'dice', sealed: true },
    ]);
  });

  it('shows a room new to us as its place in the list until it opens', () => {
    expect(mergeRooms([], [{ id: 'a', box: BOX }, { id: 'b', box: BOX }])).toEqual([
      { id: 'a', box: BOX, label: 'Room 1', icon: expect.any(String), sealed: true },
      { id: 'b', box: BOX, label: 'Room 2', icon: expect.any(String), sealed: true },
    ]);
  });

  it('keeps a room marked while the box it holds has not opened yet', () => {
    expect(mergeRooms([{ id: 'a', box: BOX, label: 'Room 1', icon: 'i', sealed: true }], [{ id: 'a', box: BOX }])[0]).toMatchObject({ sealed: true });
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
    expect(r.record).toEqual({ spaceId: SPACE, patch: { ownerId: ME } });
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

  it('does not seed for a Space we are not connected to', () => {
    const r = decideSpaceSync(ownerState(ME, 'other'), ctx());
    expect(r.seed).toBeUndefined();
    expect(r.record).toEqual({ spaceId: 'other', patch: { ownerId: ME } });
  });
});

describe('kicked', () => {
  it('returns to the lobby with a notice on a room kick', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'room', reason: 'kicked' }, ctx());
    expect(r.cue).toBe('kicked');
    expect(r.roomKickNotice).toBeTruthy();
  });

  it('removes the Space we were kicked or banned from, saying which', () => {
    expect(decideSpaceSync({ type: 'kicked', scope: 'space', spaceId: SPACE, reason: 'kicked' }, ctx())).toEqual({
      cue: 'kicked',
      removal: { spaceId: SPACE, notice: 'You were removed from Lounge.' },
    });
    expect(decideSpaceSync({ type: 'kicked', scope: 'space', spaceId: SPACE, reason: 'banned' }, ctx()).removal).toEqual({
      spaceId: SPACE,
      notice: 'You were banned from Lounge.',
    });
  });

  it('never removes a Space other than the one we are connected to', () => {
    expect(decideSpaceSync({ type: 'kicked', scope: 'space', spaceId: 'other', reason: 'banned' }, ctx())).toEqual({
      cue: 'kicked',
    });
  });

  it('says the room was deleted, with the cue, when that is why we are out', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'room', room: 'gaming', reason: 'room-deleted' }, ctx());
    expect(r).toEqual({ cue: 'kicked', roomKickNotice: 'This room was deleted.' });
  });

  it('explains a refused entry without the moderation cue, since nobody acted on us', () => {
    expect(decideSpaceSync({ type: 'kicked', scope: 'room', room: 'duo', reason: 'room-full' }, ctx())).toEqual({
      roomKickNotice: 'That room is full.',
    });
    expect(decideSpaceSync({ type: 'kicked', scope: 'room', room: 'duo', reason: 'room-locked' }, ctx())).toEqual({
      roomKickNotice: 'That room is locked.',
    });
  });
});

describe('join-denied', () => {
  it('removes a Space that refuses us as banned', () => {
    expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason: 'banned' }, ctx())).toEqual({
      removal: { spaceId: SPACE, notice: 'You are banned from Lounge.' },
    });
  });

  it('removes a Space that has moved, saying to ask for the new code', () => {
    expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason: 'space-moved' }, ctx())).toEqual({
      removal: { spaceId: SPACE, notice: 'Lounge moved · Ask the owner for the new code' },
    });
  });

  it('keeps a Space refused for a reason that can pass', () => {
    for (const reason of ['space-locked', 'space-full', 'identity-conflict'] as const) {
      expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason }, ctx())).toEqual({});
    }
  });

  const unwelcomed = ctx({ findSpace: () => space({ name: 'Space', sealed: ['name'] }) });

  it('removes a Space refused on its first join, whatever the reason', () => {
    expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason: 'space-locked' }, unwelcomed)).toEqual({
      removal: { spaceId: SPACE, notice: 'This Space is locked.' },
    });
  });

  it('never names a Space by its placeholder', () => {
    expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason: 'banned' }, unwelcomed)).toEqual({
      removal: { spaceId: SPACE, notice: 'You are banned from this Space.' },
    });
  });

  it('keeps a welcomed Space whose name never opened', () => {
    const keyless = ctx({ findSpace: () => space({ name: 'Space', sealed: ['name'], boxes: { name: BOX }, rooms: ROOMS }) });
    expect(decideSpaceSync({ type: 'join-denied', spaceId: SPACE, reason: 'space-locked' }, keyless)).toEqual({});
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
    expect(decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: WIRE_ROOMS }, other).record).toBeUndefined();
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

  it('takes the room list the server holds for the Space we are connected to, merged onto ours', () => {
    const r = decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: WIRE_ROOMS }, ctx({ findSpace: () => space({ rooms: ROOMS }) }));
    expect(r).toEqual({ record: { spaceId: SPACE, patch: { rooms: ROOMS } } });
  });
});

describe('welcome', () => {
  it('changes only the room list on an ordinary room switch, which omits every Space field', () => {
    expect(decideSpaceSync(welcome({ rooms: WIRE_ROOMS }), ctx({ findSpace: () => space({ rooms: ROOMS }) }))).toStrictEqual({
      record: { spaceId: SPACE, patch: { rooms: ROOMS } },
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
    expect(decideSpaceSync(welcome({ bannerBox: null }), unsealed).record?.patch).toStrictEqual({ rooms: [] });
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
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: ME, pending: undefined });
  });

  it('holds the marker for the next fresh join while the edit is not sealed yet', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: 'box-server' }), pending({ boxes: undefined }));
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: ME, pending: ['name'] });
  });

  it('drops it unsent when the server says somebody else owns the Space now', () => {
    const r = decideSpaceSync(welcome({ ownerId: 'them', spaceNameBox: 'box-server' }), pending());
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: 'them', pending: undefined, boxes: { name: 'box-server' }, sealed: ['name'] });
  });

  it('leaves it alone on an ordinary room switch', () => {
    // A room-switch welcome omits ownerId, so the marker must survive to the
    // next fresh join rather than being spent with nothing sent.
    expect(decideSpaceSync(welcome({}), pending())).toStrictEqual({ record: { spaceId: SPACE, patch: { rooms: [] } } });
  });

  it("pushes a banner and accent set while away instead of taking the server's, a clear included", () => {
    const away = pending({ boxes: { name: BOX, bannerDataUrl: 'box-banner', uiAccentColor: null }, pending: ['bannerDataUrl', 'uiAccentColor'] });
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceNameBox: BOX, bannerBox: 'box-old', uiAccentBox: 'box-old-accent' }), away);
    expect(r.send).toEqual([
      { type: 'set-banner', box: 'box-banner' },
      { type: 'set-space-ui-accent', box: null },
    ]);
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: ME, pending: undefined });
  });

  it('pushes nothing the server already holds, as it does after our join seeded it', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, bannerBox: 'box-banner' }), pending({ boxes: { bannerDataUrl: 'box-banner' }, pending: ['bannerDataUrl'] }));
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: ME, pending: undefined });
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
    expect(decideSpaceEdit(lounge, { customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' }, true)).toEqual({
      patch: { customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' },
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
