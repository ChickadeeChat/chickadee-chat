import { describe, expect, it } from 'vitest';
import type { Room, ServerMessage, SpaceInfo } from '@chickadee/shared';
import { decideSpaceEdit, decideSpaceSync, type SpaceSyncContext } from './spaceSync';

const ME = 'user-me';
const SPACE = 'space-1';
const ROOMS: Room[] = [{ id: 'general', label: 'General', icon: 'hash' }];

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
  it('renames a Space we know about', () => {
    const r = decideSpaceSync({ type: 'space-renamed', spaceId: SPACE, newSpaceName: 'Den' }, ctx());
    expect(r.record).toEqual({ spaceId: SPACE, patch: { name: 'Den' } });
  });

  it('ignores a rename for a Space this client has no record of', () => {
    const r = decideSpaceSync({ type: 'space-renamed', spaceId: 'other', newSpaceName: 'Den' }, ctx());
    expect(r.record).toBeUndefined();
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

  it('leaves a space kick to the presence reducer, cue only', () => {
    const r = decideSpaceSync({ type: 'kicked', scope: 'space', reason: 'banned' }, ctx());
    expect(r.cue).toBe('kicked');
    expect(r.roomKickNotice).toBeUndefined();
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

describe('scoping', () => {
  it('ignores moderation state and room lists for another Space', () => {
    const other = ctx({ currentSpaceId: 'other' });
    expect(decideSpaceSync({ type: 'ban-state', spaceId: SPACE, bannedUsers: [] }, other).record).toBeUndefined();
    expect(
      decideSpaceSync({ type: 'space-lock-state', spaceId: SPACE, locked: true }, other).record,
    ).toBeUndefined();
    expect(
      decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://a'] }, other).record,
    ).toBeUndefined();
    expect(
      decideSpaceSync({ type: 'space-shared-folders-state', spaceId: SPACE, off: true }, other).record,
    ).toBeUndefined();
    expect(decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: ROOMS }, other).record).toBeUndefined();
  });

  it('cues a room lock only for the room we are actually in', () => {
    const lock = (room: string): ServerMessage => ({ type: 'room-lock-state', spaceId: SPACE, room, locked: true });
    expect(decideSpaceSync(lock('general'), ctx()).cue).toBe('locked');
    expect(decideSpaceSync(lock('other-room'), ctx()).cue).toBeUndefined();
  });

  it("persists the owner's shared-folder switch, with no cue", () => {
    const r = decideSpaceSync({ type: 'space-shared-folders-state', spaceId: SPACE, off: true }, ctx());
    expect(r).toEqual({ record: { spaceId: SPACE, patch: { sharedFoldersOff: true } } });
  });

  it('persists the fallback list every member carries', () => {
    const r = decideSpaceSync({ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://b'] }, ctx());
    expect(r.record).toEqual({ spaceId: SPACE, patch: { fallbackSignalingUrls: ['wss://b'] } });
  });

  it('takes the room list the server holds for the Space we are connected to', () => {
    const r = decideSpaceSync({ type: 'rooms-updated', spaceId: SPACE, rooms: ROOMS }, ctx());
    expect(r).toEqual({ record: { spaceId: SPACE, patch: { rooms: ROOMS } } });
  });
});

describe('welcome', () => {
  it('changes only the room list on an ordinary room switch, which omits every Space field', () => {
    expect(decideSpaceSync(welcome({ rooms: ROOMS }), ctx())).toStrictEqual({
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

  it('picks up a rename we were offline for', () => {
    const r = decideSpaceSync(welcome({ spaceName: 'Den' }), ctx());
    expect(r.record?.patch.name).toBe('Den');
  });

  it('keeps our name when the server has no record of one', () => {
    expect(decideSpaceSync(welcome({}), ctx()).record?.patch).not.toHaveProperty('name');
  });

  it('does not churn when the name already matches', () => {
    expect(decideSpaceSync(welcome({ spaceName: 'Lounge' }), ctx()).record?.patch).not.toHaveProperty('name');
  });

  it('patches only the moderation fields the welcome actually carried', () => {
    const r = decideSpaceSync(welcome({ spaceLocked: true }), ctx());
    expect(r.record?.patch).toStrictEqual({ rooms: [], locked: true });
  });

  it('patches the shared-folder switch only when the welcome carries a record of it', () => {
    expect(decideSpaceSync(welcome({ sharedFoldersOff: false }), ctx()).record?.patch).toStrictEqual({
      rooms: [],
      sharedFoldersOff: false,
    });
    expect(decideSpaceSync(welcome({ spaceLocked: false }), ctx()).record?.patch).not.toHaveProperty('sharedFoldersOff');
  });

  it('patches no moderation field when the welcome carries none', () => {
    expect(decideSpaceSync(welcome({ bannerDataUrl: null }), ctx()).record?.patch).toStrictEqual({
      rooms: [],
      bannerDataUrl: null,
    });
  });

  it('carries banner and accent through, including an explicit clear', () => {
    const r = decideSpaceSync(welcome({ bannerDataUrl: null, uiAccentColor: '#ff6700' }), ctx());
    expect(r.record?.patch).toMatchObject({ bannerDataUrl: null, uiAccentColor: '#ff6700' });
  });

  it('seeds moderation when the welcome confirms us as owner', () => {
    expect(decideSpaceSync(welcome({ ownerId: ME }), ctx()).seed).toBe(true);
  });

  it('does nothing at all before a Space is joined', () => {
    expect(decideSpaceSync(welcome({ ownerId: ME }), ctx({ currentSpaceId: null }))).toEqual({});
  });
});

describe('welcome — a rename made while away', () => {
  const pending = (over: Partial<SpaceInfo> = {}): SpaceSyncContext =>
    ctx({ findSpace: () => space({ name: 'Attic', pendingName: 'Attic', ownerId: ME, ...over }) });

  it('pushes it instead of taking the server name, and spends the marker', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceName: 'Lounge' }), pending());
    expect(r.send).toEqual([{ type: 'rename-space', spaceId: SPACE, newSpaceName: 'Attic' }]);
    // The whole bug: taking the server name too would revert the rename we are sending.
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: ME, pendingName: undefined });
  });

  it('drops it unsent when the server says somebody else owns the Space now', () => {
    const r = decideSpaceSync(welcome({ ownerId: 'them', spaceName: 'Basement' }), pending());
    expect(r.send).toBeUndefined();
    expect(r.record?.patch).toStrictEqual({ rooms: [], ownerId: 'them', pendingName: undefined, name: 'Basement' });
  });

  it('leaves it alone on an ordinary room switch', () => {
    // A room-switch welcome omits ownerId, so the marker must survive to the
    // next fresh join rather than being spent with nothing sent.
    expect(decideSpaceSync(welcome({}), pending())).toStrictEqual({ record: { spaceId: SPACE, patch: { rooms: [] } } });
  });

  it('still takes the server name for a Space with nothing pending', () => {
    const r = decideSpaceSync(welcome({ ownerId: ME, spaceName: 'Den' }), ctx());
    expect(r.record?.patch.name).toBe('Den');
    expect(r.record?.patch).not.toHaveProperty('pendingName');
    expect(r.send).toBeUndefined();
  });
});

describe('decideSpaceEdit', () => {
  const lounge = space({ ownerId: ME });
  const BANNER = 'data:image/webp;base64,AAAA';

  it('sends a rename made while live, and leaves nothing pending', () => {
    expect(decideSpaceEdit(lounge, { name: 'Den' }, true)).toEqual({
      patch: { name: 'Den' },
      send: [{ type: 'rename-space', spaceId: SPACE, newSpaceName: 'Den' }],
    });
  });

  it('holds a rename made away from the Space for the next join, sending nothing', () => {
    expect(decideSpaceEdit(lounge, { name: 'Den' }, false)).toEqual({
      patch: { name: 'Den', pendingName: 'Den' },
      send: [],
    });
  });

  it('trims the name and compares it case-sensitively, so a capitalisation-only change is a rename', () => {
    expect(decideSpaceEdit(lounge, { name: '  lounge ' }, true).send).toEqual([
      { type: 'rename-space', spaceId: SPACE, newSpaceName: 'lounge' },
    ]);
  });

  it('neither sends nor holds a name that did not change', () => {
    expect(decideSpaceEdit(lounge, { name: ' Lounge ' }, false)).toEqual({ patch: { name: 'Lounge' }, send: [] });
    expect(decideSpaceEdit(lounge, { name: 'Lounge' }, true)).toEqual({ patch: { name: 'Lounge' }, send: [] });
  });

  it('saves this machine\'s connection settings and never sends them', () => {
    expect(decideSpaceEdit(lounge, { customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' }, true)).toEqual({
      patch: { customSignalingUrl: 'ws://mine:1', joinSecret: 'shh' },
      send: [],
    });
  });

  it('sends a banner and accent set while live, a clear included', () => {
    expect(decideSpaceEdit(lounge, { bannerDataUrl: null, uiAccentColor: '#00ff00' }, true).send).toEqual([
      { type: 'set-banner', bannerDataUrl: null },
      { type: 'set-space-ui-accent', uiAccentColor: '#00ff00' },
    ]);
  });

  it('keeps a banner set away from the Space, sending nothing', () => {
    expect(decideSpaceEdit(lounge, { bannerDataUrl: BANNER }, false)).toEqual({ patch: { bannerDataUrl: BANNER }, send: [] });
  });
});
