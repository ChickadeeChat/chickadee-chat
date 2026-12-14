import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import {
  MAX_ID_LEN,
  SEALED_TEXT_MAX_LEN,
  SOURCE_URL,
  wireCap,
  PEER_MIRRORS,
  isFinalClose,
  isFreshJoinWelcome,
  moveStatement,
  ownerStatement,
  type ClientMessage,
  type MirrorPayload,
  type PeerMirrorType,
  type ServerMessage,
} from '@chickadee/shared';
import {
  isKnownSpace,
  resetState,
  spaceMoved,
  spaceBanners,
  spaceBans,
  spaceFallbacks,
  spaceOwners,
  spaceOwnerChains,
  spaceConnections,
  presenceOf,
  rosterKnows,
  spaceSwitches,
  spaceUiAccents,
  spaces,
  rooms,
  roomLocks,
  spotlights,
  serverInfo,
} from '../state';
import { MAX_IDENTITIES_PER_SPACE, MAX_STICKY_SPACES, STICKY_IDLE_EVICT_MS } from '../config';
import { FakeSocket, TEST_ROOMS, TEST_BOX as BOX, TEST_SPACE, deliver, deliverJoin, member, nameBoxOf, testIdentity, type Member } from './sessionFakes';
import { endConnection, handleJoinRoom, leaveRoom } from './room';
import { handleKickUser } from './moderation';

const ADA = 'a'.repeat(43);
const CY = 'c'.repeat(43);
const OWNER = 'o'.repeat(43);

const socket = (): FakeSocket => new FakeSocket();
const asWs = (s: FakeSocket): WebSocket => s as unknown as WebSocket;

function joinMsg(over: Partial<Extract<ClientMessage, { type: 'join' }>> = {}): Extract<ClientMessage, { type: 'join' }> {
  const userId = over.userId ?? 'user-ada';
  return {
    type: 'join',
    spaceId: 'space-1',
    room: 'general',
    nameBox: BOX,
    userId,
    rooms: [{ id: 'general', box: BOX }],
    ...over,
  } as Extract<ClientMessage, { type: 'join' }>;
}

const join = (s: FakeSocket, over?: Partial<Extract<ClientMessage, { type: 'join' }>>) =>
  deliverJoin(asWs(s), joinMsg(over));

afterEach(() => resetState());

/** A value per mirror, already in the form the server keeps, so none is clamped on the way in. */
const SAMPLES: { [T in PeerMirrorType]: MirrorPayload<T> } = {
  'mic-state': { muted: true },
  'speaking-state': { speaking: true },
  'cam-state': { on: true },
  'screen-state': { streamId: 'stream-1' },
  'deafen-state': { deafened: true },
  'status-state': { box: BOX },
  'avatar-state': { box: BOX },
  'voice-state': { box: BOX },
  'accent-state': { box: BOX },
  'name-state': { box: BOX },
  'soundboard-manifest-state': { box: BOX },
  'shared-folder-state': { shared: true },
  'whisper-state': { off: true, key: `${'A'.repeat(43)}=.${'B'.repeat(43)}=.${'s'.repeat(86)}` },
  'host-state': { fp: 'f'.repeat(43) },
  'sink-state': { subscriptions: ['user-b'], wantsVideo: false },
};

// The client's Local Peer sends a mirror the join carries only when it changes,
// never after a reconnect, so one the server stopped reading from the join would
// be lost on every reconnect.
describe('handleJoin: the mirrors the join carries', () => {
  it('builds the Peer from every mirror the table says rides the join', () => {
    const carried = (Object.keys(PEER_MIRRORS) as PeerMirrorType[]).filter((type) => PEER_MIRRORS[type].join);
    expect(carried.length).toBeGreaterThan(0);
    carried.forEach((type, i) => {
      const spec = PEER_MIRRORS[type] as unknown as { join: (p: unknown) => object; patch: (p: unknown) => object };
      const conn = join(socket(), { userId: `user-${i}`, ...spec.join(SAMPLES[type]) });
      expect(conn?.peer, type).toMatchObject(spec.patch(SAMPLES[type]));
    });
  });
});

describe('handleJoin: capabilities', () => {
  it("relays each joiner's capabilities on its Peer, and none for a join without them", () => {
    const ada = socket();
    join(ada, { caps: ['future-feature'] });
    const bob = socket();
    join(bob, { userId: 'user-bob' });
    expect(bob.first('welcome')?.peers.map((p) => p.caps)).toEqual([['future-feature']]);
    expect(ada.first('peer-joined')?.peer.caps).toEqual([]);
  });
});

describe('handleJoin: shared folders', () => {
  it("takes the joiner's shared-folder flag, and nothing but true turns it on", () => {
    expect(join(socket(), { userId: 'user-a', sharedFolder: true })?.peer.sharedFolder).toBe(true);
    expect(join(socket(), { userId: 'user-b', sharedFolder: 'yes' as never })?.peer.sharedFolder).toBe(false);
    expect(join(socket(), { userId: 'user-c' })?.peer.sharedFolder).toBe(false);
  });

  it("carries the owner's switches in welcome only when the server holds a record of them", () => {
    const before = socket();
    join(before);
    expect(before.first('welcome')).not.toHaveProperty('spaceSwitches');

    spaceSwitches.set('space-1', { sharedFoldersOff: true });
    const after = socket();
    join(after, { userId: 'user-b' });
    expect(after.first('welcome')?.spaceSwitches).toEqual({ sharedFoldersOff: true });
  });
});

describe('handleJoin: a restarted server', () => {
  it('leaves the bans and backups out of welcome until it holds a record, so the owner can reseed them', () => {
    const before = socket();
    join(before);
    const w = before.first('welcome');
    expect(w).not.toHaveProperty('bannedUsers');
    expect(w).not.toHaveProperty('fallbackSignalingUrls');

    spaceBans.set('space-1', new Map());
    spaceFallbacks.set('space-1', []);
    const after = socket();
    join(after, { userId: 'user-b' });
    expect(after.first('welcome')).toMatchObject({ bannedUsers: [], fallbackSignalingUrls: [] });
  });
});

describe('chat catch-up', () => {
  it('names the room on a relayed room line and on its catch-up, never on a Space line', () => {
    const ada = member('ada');
    const bo = member('bo');
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:2', scope: 'space' });
    expect(bo.fake.of('chat').map((m) => ('room' in m ? m.room : null))).toEqual(['general', null]);

    const fresh = socket();
    join(fresh, { userId: 'user-eve', displayName: 'Eve', room: 'general' });
    const w = fresh.first('welcome');
    expect(w?.recentRoomChat?.map((l) => l.room)).toEqual(['general']);
    expect(w?.recentSpaceChat?.map((l) => l.room)).toEqual([undefined]);
  });

  it('replays the Space chat on a fresh join and the room chat at both welcome sites', () => {
    const ada = member('ada');
    const cy = member('cy', null);
    deliver(cy, { type: 'chat', box: BOX, mid: 'uc:1', scope: 'space' });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });

    const fresh = socket();
    join(fresh, { userId: 'user-eve', displayName: 'Eve', room: 'general' });
    const w = fresh.first('welcome');
    expect(w?.recentSpaceChat?.map((l) => [l.mid, l.nameBox])).toEqual([['uc:1', nameBoxOf('cy')]]);
    expect(w?.recentRoomChat?.map((l) => [l.mid, l.nameBox, l.box])).toEqual([['ua:1', nameBoxOf('ada'), BOX]]);
    expect(w?.recentRoomChat?.[0]?.ago).toBeGreaterThanOrEqual(0);

    handleJoinRoom(cy, 'general');
    const switched = cy.fake.of('welcome').at(-1);
    expect(switched?.recentRoomChat?.map((l) => l.mid)).toEqual(['ua:1']);
    expect(switched).not.toHaveProperty('recentSpaceChat');
  });

  it('replays a roll among the lines, and says rolls are sealed on a fresh join only', () => {
    const ada = member('ada');
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });
    deliver(ada, { type: 'roll', mid: 'ua:2', box: BOX });
    const [rolled] = ada.fake.of('roll');

    const fresh = socket();
    join(fresh, { userId: 'user-eve', displayName: 'Eve', room: 'general' });
    const w = fresh.first('welcome');
    expect(w?.sealedRolls).toBe(true);
    expect(w?.carry).toBe(true);
    expect(w?.recentRoomChat?.map((l) => l.mid)).toEqual(['ua:1', 'ua:2']);
    expect(w?.recentRoomChat?.[1]).toMatchObject({ nameBox: nameBoxOf('ada'), room: 'general', box: BOX, nonce: rolled!.nonce });

    handleJoinRoom(ada, 'lounge');
    expect(ada.fake.of('welcome').at(-1)).not.toHaveProperty('sealedRolls');
    expect(ada.fake.of('welcome').at(-1)).not.toHaveProperty('carry');
  });

  it('offers the source address on a fresh join only, and none when the operator sets it empty', () => {
    const ada = member('ada');
    const fresh = socket();
    join(fresh, { userId: 'user-eve', displayName: 'Eve', room: 'general' });
    expect(fresh.first('welcome')?.sourceUrl).toBe(SOURCE_URL);
    handleJoinRoom(ada, 'lounge');
    expect(ada.fake.of('welcome').at(-1)).not.toHaveProperty('sourceUrl');

    serverInfo.sourceUrl = '';
    try {
      const bare = socket();
      join(bare, { userId: 'user-fay', displayName: 'Fay', room: 'general' });
      expect(bare.first('welcome')).not.toHaveProperty('sourceUrl');
    } finally {
      serverInfo.sourceUrl = SOURCE_URL;
    }
  });

  it("forgets the room's chat when its session ends, but not the Space's", () => {
    const ada = member('ada');
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:1' });
    deliver(ada, { type: 'chat', box: BOX, mid: 'ua:2', scope: 'space' });
    handleJoinRoom(ada, null);
    const fresh = socket();
    join(fresh, { userId: 'user-eve', displayName: 'Eve', room: 'general' });
    expect(fresh.first('welcome')?.recentRoomChat).toEqual([]);
    expect(fresh.first('welcome')?.recentSpaceChat?.map((l) => l.mid)).toEqual(['ua:2']);
  });
});

describe("handleJoin: a mover's moved-from list", () => {
  const MOVER = testIdentity();
  const mark = (spaceId: string, by = MOVER) => ({ spaceId, ownerId: by.userId, sig: by.sign(moveStatement(spaceId)) });

  it('marks a Space the server holds no record of, refusing a later join that names its owner, with the mark', () => {
    join(socket(), { movedFrom: [mark('old-space')] });
    const late = socket();
    expect(join(late, { userId: 'user-bo', spaceId: 'old-space', ownerId: MOVER.userId })).toBeNull();
    expect(late.first('join-denied')).toEqual({ type: 'join-denied', spaceId: 'old-space', reason: 'space-moved', ...mark('old-space') });
  });

  it('a mark signed by someone else refuses nobody who names a different owner', () => {
    const forger = testIdentity();
    join(socket(), { movedFrom: [mark('old-space', forger)] });
    expect(join(socket(), { userId: 'user-bo', spaceId: 'old-space', ownerId: MOVER.userId })).not.toBeNull();
    expect(join(socket(), { userId: 'user-cy', spaceId: 'old-space' })).not.toBeNull();
  });

  it("stores no mark whose signature does not cover its Space", () => {
    join(socket(), { movedFrom: [{ ...mark('old-space'), sig: MOVER.sign(moveStatement('other-space')) }] });
    expect(spaceMoved.size).toBe(0);
  });

  it("marks a Space the server knows only under its recorded owner, and never the Space being joined", () => {
    join(socket(), { userId: 'user-bo', spaceId: 'old-space', ownerId: OWNER });
    join(socket(), { userId: 'user-ada', movedFrom: [mark('old-space'), mark('space-1')] });
    expect(spaceMoved.size).toBe(0);

    spaceOwners.set('old-space', MOVER.userId);
    join(socket(), { userId: 'user-ada', movedFrom: [mark('old-space')] });
    const late = socket();
    expect(join(late, { userId: 'user-cy', spaceId: 'old-space' })).toBeNull();
    expect(late.first('join-denied')?.reason).toBe('space-moved');
  });

  describe('a member who missed a hand-over before the move', () => {
    const BEFORE = testIdentity();
    const handedOn = (to = MOVER, by = BEFORE) => [{ gen: 1, ownerId: to.userId, sig: by.sign(ownerStatement('old-space', 1, to.userId)) }];
    const chained = (to = MOVER, by = BEFORE) => ({ ...mark('old-space', to), ownerChain: handedOn(to, by) });

    it('is refused on a server recording no owner, with the hand-overs that lead from the owner it names', () => {
      join(socket(), { movedFrom: [chained()] });
      const late = socket();
      expect(join(late, { userId: 'user-bo', spaceId: 'old-space', ownerId: BEFORE.userId })).toBeNull();
      expect(late.first('join-denied')).toEqual({ type: 'join-denied', spaceId: 'old-space', reason: 'space-moved', ...chained() });
    });

    it('is refused where it seeded the owner before the move first, once a mover re-marks it', () => {
      expect(join(socket(), { userId: 'user-bo', spaceId: 'old-space', ownerId: BEFORE.userId })).not.toBeNull();
      join(socket(), { userId: 'user-ada', movedFrom: [chained()] });
      const late = socket();
      expect(join(late, { userId: 'user-cy', spaceId: 'old-space' })).toBeNull();
      expect(late.first('join-denied')?.reason).toBe('space-moved');
    });

    it('is never refused on hand-overs its owner did not sign', () => {
      const forger = testIdentity();
      join(socket(), { movedFrom: [chained(forger, forger)] });
      expect(join(socket(), { userId: 'user-bo', spaceId: 'old-space', ownerId: BEFORE.userId })).not.toBeNull();
    });
  });

  it('marks nothing for a join a gate refuses', () => {
    spaceOwners.set('space-1', MOVER.userId);
    const key = `space-1:${MOVER.userId}`;
    spaceMoved.set(key, mark('space-1'));
    join(socket(), { movedFrom: [mark('old-space')] });
    expect([...spaceMoved.keys()]).toEqual([key]);
  });
});

describe('handleJoin: the owner and its hand-overs', () => {
  const CREATOR = testIdentity();
  const NEXT = testIdentity();
  const link = (gen: number, to: string, by: ReturnType<typeof testIdentity>) => ({ gen, ownerId: to, sig: by.sign(ownerStatement('space-1', gen, to)) });
  const CHAIN = [link(1, NEXT.userId, CREATOR)];

  it("seeds an unowned Space with the joiner's owner and hand-overs, and names both in the welcome", () => {
    const s = socket();
    join(s, { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get('space-1')).toBe(NEXT.userId);
    expect(s.first('welcome')).toMatchObject({ ownerId: NEXT.userId, ownerChain: CHAIN });
  });

  it('seeds nothing from hand-overs that end elsewhere or break on the way', () => {
    join(socket(), { ownerId: CREATOR.userId, ownerChain: CHAIN });
    const forger = testIdentity();
    join(socket(), { userId: 'user-bo', ownerId: 'user-x'.padEnd(43, 'x'), ownerChain: [...CHAIN, link(2, 'user-x'.padEnd(43, 'x'), forger)] });
    expect(spaceOwners.has('space-1')).toBe(false);
  });

  it("moves an owned Space on along a joiner's verified hand-overs, telling everyone else", () => {
    spaceOwners.set('space-1', CREATOR.userId);
    const bystander = member('cy');
    const s = socket();
    join(s, { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get('space-1')).toBe(NEXT.userId);
    expect(bystander.fake.of('owner-state')).toEqual([{ type: 'owner-state', spaceId: 'space-1', ownerId: NEXT.userId, ownerChain: CHAIN }]);
    expect(s.has('owner-state')).toBe(false);
    expect(s.first('welcome')?.ownerId).toBe(NEXT.userId);
  });

  it("records no unsigned hand-overs from a join that names the owner it already holds", () => {
    spaceOwners.set('space-1', CREATOR.userId);
    const bystander = member('cy');
    join(socket(), { ownerId: CREATOR.userId, ownerChain: [{ gen: 5, ownerId: CREATOR.userId, sig: 'x'.repeat(86) }] });
    expect(spaceOwnerChains.has('space-1')).toBe(false);
    expect(bystander.fake.has('owner-state')).toBe(false);
  });

  it('never moves an owner along hand-overs that do not start from them', () => {
    const squatter = testIdentity();
    spaceOwners.set('space-1', squatter.userId);
    join(socket(), { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get('space-1')).toBe(squatter.userId);

    spaceOwners.set('space-1', NEXT.userId);
    spaceOwnerChains.set('space-1', CHAIN);
    join(socket(), { userId: 'user-bo', ownerId: CREATOR.userId });
    expect(spaceOwners.get('space-1')).toBe(NEXT.userId);
  });

  it('names the hand-overs on a denial that names the owner', () => {
    spaceOwners.set('space-1', NEXT.userId);
    spaceOwnerChains.set('space-1', CHAIN);
    spaceBans.set('space-1', new Map([['user-ada', 'Ada']]));
    const s = socket();
    join(s);
    expect(s.first('join-denied')).toEqual({ type: 'join-denied', spaceId: 'space-1', reason: 'banned', ownerId: NEXT.userId, ownerChain: CHAIN });
  });
});

describe('handleJoin: admission gates', () => {
  it('a refused join returns null and leaves the live session of its userId open', () => {
    const first = socket();
    const conn = join(first)!;
    spaceBans.set('space-1', new Map([['user-ada', 'Ada']]));
    const again = socket();
    expect(join(again)).toBeNull();
    expect(again.first('join-denied')?.reason).toBe('banned');
    expect(spaceConnections.get('space-1')?.get(conn.peer.id)).toBe(conn);
    expect(first.closedWith).toBeNull();
  });

  it('admits a fresh joiner and welcomes them', () => {
    const s = socket();
    const conn = join(s);
    expect(conn).not.toBeNull();
    expect(s.first('welcome')?.selfId).toBe(conn!.peer.id);
    expect(conn!.peer.userId).toBe('user-ada');
  });

  it('refuses a locked room without refusing the Space, and the owner bypasses that lock', () => {
    join(socket()); // creates the room
    roomLocks.set('space-1:general', new Set(['user-ada']));

    const blocked = socket();
    const conn = join(blocked, { userId: 'user-bob' });
    expect(conn?.room).toBeNull();
    expect(blocked.first('kicked')).toMatchObject({ scope: 'room', room: 'general', reason: 'room-locked' });
    expect(blocked.has('join-denied')).toBe(false);
    expect(presenceOf('space-1', 'user-bob')?.roomId).toBeNull();

    spaceOwners.set('space-1', 'user-owner');
    expect(join(socket(), { userId: 'user-owner' })?.room).toBe('space-1:general');
  });

  it('lands the ninth peer in no room with a room-full kick, still connected', () => {
    for (let i = 0; i < 8; i++) {
      expect(join(socket(), { userId: `user-${i}` })?.room).toBe('space-1:general');
    }
    const ninth = socket();
    expect(join(ninth, { userId: 'user-9' })?.room).toBeNull();
    expect(ninth.first('kicked')).toMatchObject({ room: 'general', reason: 'room-full' });
    expect(ninth.closed).toBe(false);
  });

  it("refuses a room at its own user limit, which binds the owner too", () => {
    const limited = { rooms: [{ id: 'general', box: BOX, userLimit: 2 }] };
    spaceOwners.set('space-1', 'user-owner');
    expect(join(socket(), { userId: 'user-1', ...limited })?.room).toBe('space-1:general');
    expect(join(socket(), { userId: 'user-2', ...limited })?.room).toBe('space-1:general');
    const owner = socket();
    expect(join(owner, { userId: 'user-owner', ...limited })?.room).toBeNull();
    expect(owner.first('kicked')?.reason).toBe('room-full');
  });

  it("seeds the room list only when the server has none, so a joiner's stale copy cannot undo a saved setting", () => {
    const saved = [{ id: 'general', box: BOX, featuresOff: ['soundboard' as const] }];
    spaces.set('space-1', saved);

    const s = socket();
    join(s, { rooms: [{ id: 'general', box: BOX }] });

    expect(spaces.get('space-1')).toBe(saved);
    expect(s.first('welcome')).toMatchObject({ rooms: saved });
  });

  it("restores the owner from a joiner's saved copy, never over the owner the server holds", () => {
    const s = socket();
    join(s, { userId: 'user-bob', ownerId: ADA });
    expect(spaceOwners.get('space-1')).toBe(ADA);
    expect(s.first('welcome')?.ownerId).toBe(ADA);

    join(socket(), { userId: 'user-cy', ownerId: CY });
    expect(spaceOwners.get('space-1')).toBe(ADA);
  });

  it('ignores a join without a userId, as it does one without a spaceId', () => {
    const s = socket();
    expect(join(s, { userId: '' })).toBeNull();
    expect(join(s, { userId: '  ' })).toBeNull();
    expect(join(s, { spaceId: '' })).toBeNull();
    expect(join(s, { spaceId: 42 as never })).toBeNull();
    expect(s.sent).toEqual([]);
  });

  it('a flood of fresh Spaces cannot evict a recently active one, and is refused once the table is full', () => {
    const owner = join(socket(), { userId: OWNER, room: null, ownerId: OWNER })!;
    endConnection(owner, 'closed');
    let refused = 0;
    for (let i = 0; i < MAX_STICKY_SPACES; i++) {
      const s = socket();
      const conn = join(s, { spaceId: `flood-${i}`, room: null });
      if (conn) endConnection(conn, 'closed');
      else if (s.closedWith === 1013) refused++;
    }
    expect(refused).toBe(1);
    expect(spaceOwners.get('space-1')).toBe(OWNER);
    expect(join(socket(), { userId: OWNER, room: null })).not.toBeNull();
  });

  it("times a Space's idle from its last connection leaving, not its last join", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const owner = join(socket(), { userId: OWNER, room: null, ownerId: OWNER })!;
    vi.setSystemTime(Date.now() + STICKY_IDLE_EVICT_MS + 1);
    endConnection(owner, 'closed');
    for (let i = 0; i < MAX_STICKY_SPACES; i++) {
      const conn = join(socket(), { spaceId: `flood-${i}`, room: null });
      if (conn) endConnection(conn, 'closed');
    }
    vi.useRealTimers();
    expect(spaceOwners.get('space-1')).toBe(OWNER);
  });
});

describe('handleJoin: every field the join carries is clamped', () => {
  it('clamps an oversized spaceId and takes the room list through sanitizeRoomList', () => {
    const conn = join(socket(), { spaceId: 'x'.repeat(500), rooms: [{ id: 'general', box: BOX }, 'junk' as never] });
    expect(conn?.space).toBe('x'.repeat(MAX_ID_LEN));
    expect(spaces.get('x'.repeat(MAX_ID_LEN))).toEqual([{ id: 'general', box: BOX }]);
  });

  it('treats an empty or junk room as no room, and a missing room list as none', () => {
    expect(join(socket(), { userId: 'user-a', room: '' })?.room).toBeNull();
    expect(join(socket(), { userId: 'user-b', room: ['general'] as never })?.room).toBeNull();
    const s = socket();
    join(s, { userId: 'user-c', spaceId: 'space-2', room: null, rooms: undefined });
    expect(s.first('welcome')?.rooms).toEqual([]);
  });

  it('builds the Peer by each field rule', () => {
    const conn = join(socket(), {
      nameBox: { name: 'Ada' } as never,
      statusBox: 'not base64!',
      avatarBox: 'https://tracker.example/a.png',
      voiceBox: 'v'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4),
      accentBox: 'red',
      soundboardBox: 'all' as never,
    });
    expect(conn?.peer).toMatchObject({
      nameBox: '',
      statusBox: '',
      avatarBox: '',
      voiceBox: '',
      accentBox: '',
      soundboardBox: '',
    });
    expect(join(socket(), { userId: 'user-b', nameBox: BOX })?.peer.nameBox).toBe(BOX);
  });

  it('seeds a banner and UI accent only from a non-null value, and a junk one seeds none', () => {
    join(socket(), { userId: 'user-a', bannerBox: null, uiAccentBox: null });
    expect(spaceBanners.has('space-1')).toBe(false);
    expect(spaceUiAccents.has('space-1')).toBe(false);

    join(socket(), { userId: 'user-b', bannerBox: 'https://tracker.example/b.png', uiAccentBox: 'red' });
    expect(spaceBanners.has('space-1')).toBe(false);
    expect(spaceUiAccents.has('space-1')).toBe(false);
  });

  it('seeds no owner from a junk ownerId', () => {
    join(socket(), { ownerId: 42 as never });
    expect(spaceOwners.has('space-1')).toBe(false);
  });

  it('seeds no owner from an ownerId that is not an identity key', () => {
    join(socket(), { ownerId: 'user-ada' });
    expect(spaceOwners.has('space-1')).toBe(false);
  });
});

describe('join-room: the room is clamped before it is stored or fanned out', () => {
  it('a room that is not a string lands in no room', () => {
    const ada = join(socket(), { room: null })!;

    deliver(ada, { type: 'join-room', room: ['general'] });
    expect(ada.room).toBeNull();
    expect(presenceOf('space-1', 'user-ada')?.roomId).toBeNull();

    deliver(ada, { type: 'join-room', room: { id: 'general' } });
    expect(ada.room).toBeNull();
  });

  it("an array-shaped copy of a full room's id gets no second member in", () => {
    const limited = { rooms: [{ id: 'general', box: BOX, userLimit: 1 }] };
    join(socket(), { userId: 'user-ada', ...limited });
    const bob = join(socket(), { userId: 'user-bob', room: null, ...limited })!;

    deliver(bob, { type: 'join-room', room: ['general'] });

    expect(bob.room).toBeNull();
    expect(rooms.get('space-1:general')?.size).toBe(1);
  });

  it('an oversized room id is clamped', () => {
    const ada = join(socket(), { room: null, rooms: [{ id: 'r'.repeat(MAX_ID_LEN), box: BOX }] })!;
    deliver(ada, { type: 'join-room', room: 'r'.repeat(10_000) });
    expect(presenceOf('space-1', 'user-ada')?.roomId).toBe('r'.repeat(MAX_ID_LEN));
  });
});

describe('a room the Space does not list', () => {
  it('is refused as deleted to a member who drops, misses its deletion and rejoins it', () => {
    spaceOwners.set(TEST_SPACE, 'user-ada');
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    endConnection(bob, 'closed');
    deliver(ada, { type: 'update-rooms', spaceId: TEST_SPACE, rooms: [TEST_ROOMS[0]] });

    const back = socket();
    const conn = deliverJoin(asWs(back), {
      type: 'join', spaceId: TEST_SPACE, room: 'lounge', displayName: 'bob', userId: 'user-bob',
      rooms: TEST_ROOMS,
    });
    expect(conn?.room).toBeNull();
    expect(back.first('kicked')).toMatchObject({ scope: 'room', room: 'lounge', reason: 'room-deleted' });
    expect(presenceOf(TEST_SPACE, 'user-bob')?.roomId).toBeNull();
  });

  it('is refused as deleted on a switch, landing the member in no room', () => {
    const ada = member('ada');
    deliver(ada, { type: 'join-room', room: 'attic' });
    expect(ada.room).toBeNull();
    expect(ada.fake.first('kicked')).toMatchObject({ scope: 'room', room: 'attic', reason: 'room-deleted' });
  });
});

describe('room lock: blocks newcomers, not blips', () => {
  it('re-admits someone it remembers when their connection comes back', () => {
    join(socket(), { userId: 'user-ada' });
    join(socket(), { userId: 'user-bob' });
    roomLocks.set('space-1:general', new Set(['user-ada', 'user-bob']));

    // A reconnect on a half-open socket: the ghost cleanup drops the old connection first.
    const back = socket();
    expect(join(back, { userId: 'user-bob' })?.room).toBe('space-1:general');
    expect(back.has('kicked')).toBe(false);
  });

  it('forgets someone who left on purpose, and a refused switch keeps them in the Space', () => {
    join(socket(), { userId: 'user-ada' });
    const bobSocket = socket();
    const bob = join(bobSocket, { userId: 'user-bob' })!;
    roomLocks.set('space-1:general', new Set(['user-ada', 'user-bob']));

    handleJoinRoom(bob, null);
    handleJoinRoom(bob, 'general');

    expect(bob.room).toBeNull();
    expect(bobSocket.closed).toBe(false);
    expect(bobSocket.sent.filter((m) => m.type === 'kicked').at(-1)).toMatchObject({ reason: 'room-locked' });
    const welcome = bobSocket.sent.filter((m) => m.type === 'welcome').at(-1);
    expect(welcome?.type === 'welcome' && welcome.peers).toEqual([]);
    expect(presenceOf('space-1', 'user-bob')?.roomId).toBeNull();
  });

  it('forgets someone who switched straight to another room', () => {
    const both = [{ id: 'general', box: BOX }, { id: 'lounge', box: BOX }];
    join(socket(), { userId: 'user-ada', rooms: both });
    const bob = join(socket(), { userId: 'user-bob', rooms: both })!;
    roomLocks.set('space-1:general', new Set(['user-ada', 'user-bob']));

    handleJoinRoom(bob, 'lounge');

    expect(bob.room).toBe('space-1:lounge');
    expect(roomLocks.get('space-1:general')).toEqual(new Set(['user-ada']));
  });

  it('announces the lock lifting when the last member leaves', () => {
    const ada = join(socket(), { userId: 'user-ada' })!;
    const lobby = socket();
    join(lobby, { userId: 'user-lobby', room: null });
    roomLocks.set('space-1:general', new Set(['user-ada']));

    handleJoinRoom(ada, null);

    expect(roomLocks.has('space-1:general')).toBe(false);
    expect(lobby.first('room-lock-state')).toMatchObject({ room: 'general', locked: false });
  });
});

describe('handleJoin: a reconnect evicts its ghost', () => {
  it("tells the ghost's room it dropped, then that it joined again, so the room can keep its links", () => {
    const watcher = socket();
    join(watcher, { userId: 'user-bob' });
    const first = join(socket())!;
    watcher.sent.length = 0;

    const second = join(socket())!;

    expect(watcher.of('peer-left')).toEqual([{ type: 'peer-left', peerId: first.peer.id, dropped: true }]);
    expect(watcher.of('peer-joined').map((m) => m.peer.id)).toEqual([second.peer.id]);
  });

  it('a genuine reconnect evicts its own ghost', () => {
    const stale = socket();
    const first = join(stale)!;

    const fresh = socket();
    const second = join(fresh)!;

    expect(stale.closed).toBe(true);
    expect(second.peer.id).not.toBe(first.peer.id);
    expect(fresh.of('peer-left')).toEqual([]);
    const live = spaceConnections.get('space-1')!;
    expect(live.has(first.peer.id)).toBe(false);
    expect(live.has(second.peer.id)).toBe(true);
  });

  it('closes the session a second join evicts with a final code', () => {
    const first = socket();
    join(first);
    join(socket());

    expect(isFinalClose(first.closedWith ?? 0)).toBe(true);
  });
});

describe('leaving a room, on purpose or not', () => {
  const exits: [string, (conn: Member) => void][] = [
    ['leave-room', (conn) => deliver(conn, { type: 'join-room', room: null })],
    ['a disconnect', (conn) => endConnection(conn, 'closed')],
  ];

  it.each(exits)('%s frees the stage, tells the room once and passes the moderator on', (_, leave) => {
    const ada = member('ada');
    const bob = member('bob');
    member('cy');
    deliver(ada, { type: 'claim-spotlight', kind: 'screen' });
    bob.fake.sent.length = 0;

    leave(ada);

    expect(bob.fake.of('peer-left')).toEqual([{ type: 'peer-left', peerId: ada.peer.id }]);
    expect(bob.fake.of('spotlight-state')).toEqual([{ type: 'spotlight-state', holderId: null, kind: null }]);
    expect(bob.fake.of('moderator-state')).toEqual([{ type: 'moderator-state', holderId: bob.peer.id }]);
    expect(spotlights.has('space-1:general')).toBe(false);
  });

  type Ending = 'closed' | 'dropped' | 'replaced' | 'kicked' | 'banned';
  const endings: { reason: Ending; dropped: boolean; keepsLock: boolean; closeCode: number | null; kicked: boolean; evicted: boolean }[] = [
    { reason: 'closed', dropped: false, keepsLock: true, closeCode: null, kicked: false, evicted: false },
    { reason: 'dropped', dropped: true, keepsLock: true, closeCode: null, kicked: false, evicted: false },
    { reason: 'replaced', dropped: true, keepsLock: true, closeCode: 4003, kicked: false, evicted: false },
    { reason: 'kicked', dropped: false, keepsLock: false, closeCode: 4000, kicked: true, evicted: true },
    { reason: 'banned', dropped: false, keepsLock: false, closeCode: 4000, kicked: true, evicted: true },
  ];

  it.each(endings)('endConnection($reason) in a locked room', ({ reason, dropped, keepsLock, closeCode, kicked, evicted }) => {
    const ada = member('ada');
    const bob = member('bob');
    roomLocks.set('space-1:general', new Set(['user-ada', 'user-bob']));

    endConnection(ada, reason);

    expect(bob.fake.of('peer-left')).toEqual([{ type: 'peer-left', peerId: ada.peer.id, ...(dropped ? { dropped: true } : {}) }]);
    expect(roomLocks.get('space-1:general')?.has('user-ada')).toBe(keepsLock);
    expect(ada.fake.closedWith).toBe(closeCode);
    expect(ada.fake.of('kicked')).toEqual(kicked ? [{ type: 'kicked', scope: 'space', spaceId: 'space-1', reason }] : []);
    expect(rosterKnows('space-1', 'user-ada')).toBe(!evicted);
    expect(bob.fake.of('space-peer-remove')).toEqual(evicted ? [{ type: 'space-peer-remove', userId: 'user-ada' }] : []);
    expect(bob.fake.of('space-peer-room')).toEqual(evicted ? [] : [{ type: 'space-peer-room', userId: 'user-ada', roomId: null, leftAt: expect.any(Number) }]);
  });

  it.each(['left', 'kicked', 'room-deleted'] as const)('leaveRoom(%s) in a locked room lands the member in the lobby', (reason) => {
    const ada = member('ada');
    const bob = member('bob');
    roomLocks.set('space-1:general', new Set(['user-ada', 'user-bob']));

    leaveRoom(ada, reason);

    expect(bob.fake.of('peer-left')).toEqual([{ type: 'peer-left', peerId: ada.peer.id }]);
    expect(roomLocks.get('space-1:general')?.has('user-ada')).toBe(false);
    expect(ada.fake.of('kicked')).toEqual(reason === 'left' ? [] : [{ type: 'kicked', scope: 'room', room: 'general', reason }]);
    expect(ada.fake.of('welcome').at(-1)?.peers).toEqual([]);
    expect(ada.fake.closed).toBe(false);
  });

  it('a kick has told the room before the socket closes, and the close later says nothing more', () => {
    spaceOwners.set('space-1', 'user-owner');
    const owner = member('owner');
    const bob = member('bob');
    const victim = member('victim');
    bob.fake.sent.length = 0;

    handleKickUser(owner, 'user-victim', 'space');
    expect(bob.fake.of('peer-left')).toEqual([{ type: 'peer-left', peerId: victim.peer.id }]);
    bob.fake.sent.length = 0;

    endConnection(victim, 'closed');
    endConnection(victim, 'dropped');
    expect(bob.fake.sent).toEqual([]);
  });

  it.each(exits)('%s by the last member ends the room', (_, leave) => {
    leave(member('ada'));
    expect(rooms.has('space-1:general')).toBe(false);
  });

  // The full update would re-fan the mover's avatar to every member of the Space.
  it('a room hop and a disconnect tell the Space where they went, without the Peer', () => {
    const ada = member('ada');
    const lobby = member('cy', null);
    lobby.fake.sent.length = 0;
    deliver(ada, { type: 'join-room', room: 'lounge' });
    endConnection(ada, 'closed');
    const [moved, left] = lobby.fake.of('space-peer-room');
    expect(moved).toEqual({ type: 'space-peer-room', userId: ada.peer.userId, roomId: 'lounge' });
    expect(left).toEqual({ type: 'space-peer-room', userId: ada.peer.userId, roomId: null, leftAt: expect.any(Number) });
    expect(lobby.fake.of('space-peer-update')).toEqual([]);
  });
});

describe('the two room welcomes', () => {
  it('a room switch welcomes with the room alone, no Space-scoped field', () => {
    const ada = member('ada');
    deliver(ada, { type: 'join-room', room: 'lounge' });
    expect(ada.fake.first('welcome')).toEqual({
      type: 'welcome',
      selfId: ada.peer.id,
      peers: [],
      rooms: TEST_ROOMS,
      roomsRev: 0,
      spotlightHolderId: null,
      spotlightKind: null,
      moderatorId: ada.peer.id,
      mutedSoundboards: [],
      recentRoomChat: [],
    });
  });

  it('carries the room-list revision an accepted write made, to a later joiner and a room switch', () => {
    spaceOwners.set('space-1', 'user-ada');
    const ada = member('ada');
    deliver(ada, { type: 'update-rooms', spaceId: 'space-1', rooms: TEST_ROOMS, rev: 0 });

    const s = socket();
    join(s, { userId: 'user-bob' });
    expect(s.first('welcome')?.roomsRev).toBe(1);
    deliver(ada, { type: 'join-room', room: 'lounge' });
    expect(ada.fake.of('welcome').at(-1)?.roomsRev).toBe(1);
  });

  it('leaving to no room welcomes into an empty one', () => {
    const ada = member('ada');
    deliver(ada, { type: 'join-room', room: null });
    expect(ada.fake.first('welcome')).toEqual({ type: 'welcome', selfId: ada.peer.id, peers: [], rooms: TEST_ROOMS, roomsRev: 0 });
  });

  it('only a fresh join reads as one, even into a Space with no recorded owner', () => {
    const s = socket();
    const ada = join(s)!;
    deliver(ada, { type: 'join-room', room: null });
    deliver(ada, { type: 'join-room', room: 'general' });
    const [fresh, lobby, roomSwitch] = s.of('welcome');
    expect(fresh?.ownerId).toBeNull();
    expect([fresh, lobby, roomSwitch].map((w) => isFreshJoinWelcome(w!))).toEqual([true, false, false]);
  });
});

describe('the Space roster', () => {
  const ROSTER_EXPIRY_MS = 10 * 60 * 1000;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** member()'s join again, without its throw, so a refusal can be read. */
  const rejoin = (name: string) => {
    const fake = new FakeSocket();
    const conn = deliverJoin(asWs(fake), {
      type: 'join',
      spaceId: TEST_SPACE,
      room: 'general',
      displayName: name,
      userId: `user-${name}`,
      rooms: TEST_ROOMS,
    });
    return { conn, fake };
  };

  it('drops an offline member after ten minutes, and tells the Space', () => {
    const ada = member('ada');
    endConnection(member('bob'), 'closed');
    vi.advanceTimersByTime(ROSTER_EXPIRY_MS - 1);
    expect(ada.fake.has('space-peer-remove')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(ada.fake.of('space-peer-remove')).toEqual([{ type: 'space-peer-remove', userId: 'user-bob' }]);
  });

  it('a rejoin inside the window cancels the removal', () => {
    const ada = member('ada');
    endConnection(member('bob'), 'closed');
    member('bob');
    vi.advanceTimersByTime(ROSTER_EXPIRY_MS * 2);
    expect(ada.fake.has('space-peer-remove')).toBe(false);
  });

  it('a ghost-evicting rejoin leaves no removal armed', () => {
    const ada = member('ada');
    member('bob');
    expect(rejoin('bob').conn).not.toBeNull();
    vi.advanceTimersByTime(ROSTER_EXPIRY_MS * 2);
    expect(ada.fake.has('space-peer-remove')).toBe(false);
  });

  it('a locked Space readmits a dropped member for ten minutes, then not', () => {
    member('ada');
    const bob = member('bob');
    spaceSwitches.set(TEST_SPACE, { locked: true });
    endConnection(bob, 'closed');
    vi.advanceTimersByTime(ROSTER_EXPIRY_MS - 1);
    const back = rejoin('bob');
    expect(back.conn).not.toBeNull();

    endConnection(back.conn!, 'closed');
    vi.advanceTimersByTime(ROSTER_EXPIRY_MS);
    expect(rejoin('bob').fake.first('join-denied')?.reason).toBe('space-locked');
  });

  it('an emptied Space drops its connections but stays known, sticky state and all', () => {
    const ada = member('ada');
    spaceSwitches.set(TEST_SPACE, { locked: true });
    endConnection(ada, 'closed');
    expect(spaceConnections.has(TEST_SPACE)).toBe(false);
    expect(isKnownSpace(TEST_SPACE)).toBe(true);
    expect(spaceSwitches.get(TEST_SPACE)).toEqual({ locked: true });
  });

  it('outlives an emptied Space, so its last member gets back into a locked one', () => {
    const ada = member('ada');
    spaceSwitches.set(TEST_SPACE, { locked: true });
    endConnection(ada, 'closed');
    expect(rejoin('ada').conn).not.toBeNull();
  });

  it('a rejoin into an emptied Space still lists who left recently', () => {
    const ada = member('ada');
    endConnection(member('bob'), 'closed');
    endConnection(ada, 'closed');
    const ids = rejoin('ada').fake.first('space-presence')?.presence.map((p) => p.peer.userId);
    expect(ids?.sort()).toEqual(['user-ada', 'user-bob']);
  });

  it('keeps every userId a client cycles through for ten minutes, each with its whole Peer, past the per-Space identity cap', () => {
    for (let i = 0; i < MAX_IDENTITIES_PER_SPACE + 44; i++) {
      endConnection(join(socket(), { userId: `user-junk-${i}`, room: null })!, 'closed');
    }
    const late = socket();
    join(late, { userId: 'user-late', room: null });
    expect(late.first('space-presence')!.presence.length).toBeLessThanOrEqual(MAX_IDENTITIES_PER_SPACE);
  });
});

describe('a refused room switch the client clicked away from', () => {
  it('leaves the camera a member announced on their Peer when they land in the next room', () => {
    const ada = member('ada', 'general');
    member('bob', 'lounge');
    const cy = member('cy', 'general');
    deliver(ada, { type: 'cam-state', on: true });
    roomLocks.set(`${TEST_SPACE}:lounge`, new Set(['user-bob']));

    deliver(ada, { type: 'join-room', room: 'lounge' });
    deliver(ada, { type: 'join-room', room: 'general' });

    expect(ada.room).toBe(`${TEST_SPACE}:general`);
    expect(cy.fake.of('peer-joined').at(-1)?.peer.cameraOn).toBe(true);
  });
});

describe('rehome', () => {
  it("tells the rest of the room, and nobody outside it, that a member is moving the call", () => {
    const ada = member('ada');
    const bob = member('bob');
    const lounge = member('cy', null);
    deliver(ada, { type: 'rehome' });
    expect(bob.fake.of('rehome')).toEqual([{ type: 'rehome', from: ada.peer.id }]);
    expect(ada.fake.has('rehome')).toBe(false);
    expect(lounge.fake.has('rehome')).toBe(false);
  });
});
