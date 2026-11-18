import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PERSON_LIST, SPACE_SWITCH_NAMES, ledgerStatement, moveStatement, ownerStatement, type SpaceLedger, type SpaceSwitches } from '@chickadee/shared';
import type { WebSocket } from 'ws';
import {
  ROSTER_EXPIRY_MS,
  resetState,
  roomLocks,
  rooms,
  spaceBans,
  spaceFallbacks,
  spaceLedgers,
  spaceLockGrace,
  spaceMoved,
  spaceOwnerChains,
  spaceOwners,
  spaceSwitches,
  spaces,
  rosterKnows,
  switchOn,
} from '../state';
import {
  handleBanUser,
  handleKickUser,
  handleSetRoomLock,
  handleSeedModeration,
  handleSetSpaceFallbacks,
  handleSetSpaceSwitch,
  handleTransferOwnership,
  handleUnbanUser,
} from './moderation';
import { FakeSocket, TEST_BOX, TEST_ROOMS, TEST_SPACE, deliver, deliverJoin, member, nameBoxOf, testIdentity, type Member } from './deliver';
import { handleDisconnect } from './room';

const SPACE = TEST_SPACE;
const ROOM = 'space-1:general';

afterEach(() => resetState());

describe('authority is enforced at the call sites, not just in canModerate', () => {
  it('a plain member cannot kick, ban, lock or transfer', () => {
    // The room's FIRST member is its moderator by derivation, so a genuinely
    // plain member has to join behind someone else.
    member('mod');
    const plain = member('a');
    const victim = member('b');

    handleKickUser(plain, 'user-b', 'space');
    handleBanUser(plain, 'user-b');
    handleSetRoomLock(plain, 'general', true);
    handleSetSpaceSwitch(plain, 'locked', true);
    handleTransferOwnership(plain, 'user-b', 's'.repeat(86));

    expect(victim.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
    expect(roomLocks.size).toBe(0);
    expect(spaceSwitches.has(SPACE)).toBe(false);
    expect(spaceOwners.get(SPACE)).toBeUndefined();
  });

  /** Silent no-op on deny is deliberate: a deterrent, not a security boundary. */
  it('a denied command answers nothing at all', () => {
    const plain = member('a');
    member('b');
    handleBanUser(plain, 'user-b');
    expect(plain.fake.sent).toEqual([]);
  });

  it('nobody can act on themselves, owner included', () => {
    spaceOwners.set(SPACE, 'user-a');
    const owner = member('a');
    handleKickUser(owner, 'user-a', 'space');
    handleBanUser(owner, 'user-a');
    expect(owner.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
  });

  it('a room moderator cannot touch the owner', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const mod = member('a'); // first in the room = moderator
    const owner = member('owner');
    handleKickUser(mod, 'user-owner', 'room');
    expect(owner.fake.has('kicked')).toBe(false);
  });

  it('a room moderator cannot reach outside its own room', () => {
    const mod = member('a');
    const elsewhere = member('b', 'lounge');
    handleKickUser(mod, 'user-b', 'room');
    expect(elsewhere.fake.has('kicked')).toBe(false);
  });

  it('a room moderator locks their own room, never another', () => {
    const mod = member('a');
    member('b', 'lounge');
    handleSetRoomLock(mod, 'lounge', true);
    expect(roomLocks.has('space-1:lounge')).toBe(false);
    handleSetRoomLock(mod, 'general', true);
    expect(roomLocks.has(ROOM)).toBe(true);
  });

  it('space-scoped actions are owner-only, not moderator-grade', () => {
    const mod = member('a'); // moderator of ROOM
    const victim = member('b');
    handleKickUser(mod, 'user-b', 'space');
    expect(victim.fake.closedWith).toBeNull();
    handleSetSpaceFallbacks(mod, ['ws://backup']);
    expect(spaceFallbacks.get(SPACE)).toBeUndefined();
  });
});

describe('owner commands take effect', () => {
  const asOwner = () => {
    spaceOwners.set(SPACE, 'user-owner');
    return member('owner');
  };

  it('kick-space closes the target and kick-room returns them to the lobby', () => {
    const owner = asOwner();
    const victim = member('b');
    handleKickUser(owner, 'user-b', 'room');
    expect(victim.fake.first('kicked')?.scope).toBe('room');
    expect(victim.fake.closedWith).toBeNull(); // space connection survives

    const other = member('c');
    handleKickUser(owner, 'user-c', 'space');
    expect(other.fake.first('kicked')).toEqual({ type: 'kicked', scope: 'space', spaceId: SPACE, reason: 'kicked' });
    expect(other.fake.closedWith).toBe(4000);
  });

  it('ban records the display name, evicts presence, and broadcasts the list', () => {
    const owner = asOwner();
    const victim = member('b');
    handleBanUser(owner, 'user-b');

    expect(spaceBans.get(SPACE)?.get('user-b')).toBe(nameBoxOf('b'));
    // Evicted before the close, so the disconnect can't re-announce them.
    expect(rosterKnows(SPACE, 'user-b')).toBe(false);
    expect(victim.fake.closedWith).toBe(4000);
    expect(owner.fake.first('ban-state')?.bannedUsers).toEqual([
      { userId: 'user-b', nameBox: nameBoxOf('b') },
    ]);
  });

  it('kick-space drops the target from the roster, so a locked Space refuses them', () => {
    const owner = asOwner();
    const victim = member('b');
    handleSetSpaceSwitch(owner, 'locked', true);
    handleKickUser(owner, 'user-b', 'space');
    handleDisconnect(victim); // the close the kick causes
    expect(owner.fake.of('space-peer-remove')).toEqual([{ type: 'space-peer-remove', userId: 'user-b' }]);

    const back = new FakeSocket();
    deliverJoin(back as unknown as WebSocket, {
      type: 'join', spaceId: SPACE, room: 'general', displayName: 'b', userId: 'user-b',
      rooms: TEST_ROOMS,
    });
    expect(back.first('join-denied')?.reason).toBe('space-locked');
  });

  it('kick-space gives up their place in a room lock, so the locked room refuses them back', () => {
    const owner = asOwner();
    const victim = member('b');
    handleSetRoomLock(owner, 'general', true);
    handleKickUser(owner, 'user-b', 'space');
    handleDisconnect(victim); // the close the kick causes

    const back = new FakeSocket();
    const conn = deliverJoin(back as unknown as WebSocket, {
      type: 'join', spaceId: SPACE, room: 'general', displayName: 'b', userId: 'user-b',
      rooms: TEST_ROOMS,
    });
    expect(conn?.room).toBeNull();
    expect(back.first('kicked')?.reason).toBe('room-locked');
  });

  it("ban cancels an offline target's pending expiry", () => {
    vi.useFakeTimers();
    const owner = asOwner();
    handleDisconnect(member('b'));
    handleBanUser(owner, 'user-b');
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(owner.fake.of('space-peer-remove')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('unban only broadcasts when it actually removed someone', () => {
    const owner = asOwner();
    handleUnbanUser(owner, 'user-ghost');
    expect(owner.fake.has('ban-state')).toBe(false);

    spaceBans.set(SPACE, new Map([['user-b', 'Bob']]));
    handleUnbanUser(owner, 'user-b');
    expect(owner.fake.first('ban-state')?.bannedUsers).toEqual([]);
  });

  it('locks the room and the space', () => {
    const owner = asOwner();
    handleSetRoomLock(owner, 'general', true);
    expect(roomLocks.has(ROOM)).toBe(true);
    handleSetRoomLock(owner, 'general', false);
    expect(roomLocks.has(ROOM)).toBe(false);

    handleSetSpaceSwitch(owner, 'locked', true);
    expect(switchOn(SPACE, 'locked')).toBe(true);
  });

  it('locks any occupied room, never an empty one', () => {
    const owner = asOwner();
    member('b', 'lounge');
    handleSetRoomLock(owner, 'lounge', true);
    expect(roomLocks.has('space-1:lounge')).toBe(true);
    handleSetRoomLock(owner, 'empty', true);
    expect(roomLocks.has('space-1:empty')).toBe(false);
  });

  it('a room lock remembers who was inside, and a repeated lock does not re-snapshot', () => {
    const owner = asOwner();
    const b = member('b');
    handleSetRoomLock(owner, 'general', true);
    expect([...roomLocks.get(ROOM)!]).toEqual(['user-owner', 'user-b']);

    // user-b's connection drops, so they are out of the room mid-reconnect when
    // the lock is pressed again: they must keep their remembered place.
    rooms.get(ROOM)!.delete(b.peer.id);
    handleSetRoomLock(owner, 'general', true);
    expect(roomLocks.get(ROOM)!.has('user-b')).toBe(true);
  });

  it('sanitizes the backup list rather than trusting it', () => {
    const owner = asOwner();
    deliver(owner, { type: 'set-space-fallbacks', urls: ['ws://good', 'http://nope', 'not a url', 42] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['ws://good']);
  });

  const OWNER = testIdentity();
  const asSigningOwner = () => {
    spaceOwners.set(SPACE, OWNER.userId);
    return member('owner', 'general', SPACE, OWNER.userId);
  };
  const handOver = (gen: number, to: string, by = OWNER) => by.sign(ownerStatement(SPACE, gen, to));

  it("transfers ownership only on the owner's signature for the next generation, and every member hears the hand-over", () => {
    const owner = asSigningOwner();
    const b = member('b');
    for (const sig of ['', handOver(2, 'user-b'), handOver(1, 'user-c'), handOver(1, 'user-b', testIdentity())]) {
      handleTransferOwnership(owner, 'user-b', sig);
    }
    expect(spaceOwners.get(SPACE)).toBe(OWNER.userId);
    expect(b.fake.has('owner-state')).toBe(false);

    const sig = handOver(1, 'user-b');
    handleTransferOwnership(owner, 'user-b', sig);
    expect(spaceOwners.get(SPACE)).toBe('user-b');
    expect(b.fake.of('owner-state')).toEqual([{ type: 'owner-state', spaceId: SPACE, ownerId: 'user-b', ownerChain: [{ gen: 1, ownerId: 'user-b', sig }] }]);
  });

  it('numbers each hand-over on from the last', () => {
    const next = testIdentity();
    const owner = asSigningOwner();
    const nextConn = member('next', 'general', SPACE, next.userId);
    member('c');
    handleTransferOwnership(owner, next.userId, handOver(1, next.userId));
    handleTransferOwnership(nextConn, 'user-c', handOver(2, 'user-c', next));
    expect(spaceOwners.get(SPACE)).toBe('user-c');
    expect(spaceOwnerChains.get(SPACE)?.map((link) => [link.gen, link.ownerId])).toEqual([[1, next.userId], [2, 'user-c']]);
  });

  it('transfers ownership, after which the old owner has no authority', () => {
    const owner = asSigningOwner();
    member('b');
    handleTransferOwnership(owner, 'user-b', handOver(1, 'user-b'));
    expect(spaceOwners.get(SPACE)).toBe('user-b');

    const victim = member('c');
    handleKickUser(owner, 'user-c', 'space');
    expect(victim.fake.closedWith).toBeNull();
  });

  it('hands the rooms a former owner created as owner to the new owner on transfer', () => {
    const owner = asSigningOwner();
    const b = member('b');
    const made = [...TEST_ROOMS, { id: 'a', box: TEST_BOX }, { id: 'b', box: TEST_BOX }];
    deliver(owner, { type: 'update-rooms', spaceId: SPACE, rooms: made });
    expect(spaces.get(SPACE)?.filter((r) => r.createdBy === OWNER.userId)).toHaveLength(2);

    handleTransferOwnership(owner, 'user-b', handOver(1, 'user-b'));
    expect(spaces.get(SPACE)).toEqual(made);
    expect(b.fake.of('rooms-updated').at(-1)?.rooms).toEqual(made);

    // A member now, holding no created room: renaming one is denied.
    deliver(owner, { type: 'update-rooms', spaceId: SPACE, rooms: [...made.slice(0, 3), { id: 'b', box: 'QUJF'.repeat(12) }] });
    expect(spaces.get(SPACE)).toEqual(made);
  });

  it('ignores an empty or absent target id', () => {
    const owner = asOwner();
    const victim = member('b');
    deliver(owner, { type: 'kick-user', userId: '', scope: 'space' });
    deliver(owner, { type: 'kick-user', userId: ['user-b'], scope: 'space' });
    deliver(owner, { type: 'ban-user' });
    deliver(owner, { type: 'ban-user', userId: '   ' });
    expect(victim.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
  });

  it('bans any number of made-up userIds, past the MAX_PERSON_LIST every client and seed is cut to', () => {
    const owner = asOwner();
    for (let i = 0; i <= MAX_PERSON_LIST; i++) deliver(owner, { type: 'ban-user', userId: `user-made-up-${i}` });
    expect(spaceBans.get(SPACE)!.size).toBeLessThanOrEqual(MAX_PERSON_LIST);
  });
});

describe('Space switches', () => {
  const seed = (switches: SpaceSwitches) => ({ type: 'seed-moderation' as const, bannedUsers: [], switches, fallbackUrls: [] });
  const owned = () => {
    spaceOwners.set(SPACE, 'user-owner');
    return { owner: member('owner', null), guest: member('guest', null) };
  };

  describe.each(SPACE_SWITCH_NAMES)('%s', (name) => {
    it('lets only the owner set it, broadcasting each change once', () => {
      const { owner, guest } = owned();
      handleSetSpaceSwitch(guest, name, true);
      expect(spaceSwitches.get(SPACE)?.[name]).toBeUndefined();

      handleSetSpaceSwitch(owner, name, true);
      handleSetSpaceSwitch(owner, name, true);
      expect(switchOn(SPACE, name)).toBe(true);
      expect(guest.fake.of('space-switch-state')).toEqual([{ type: 'space-switch-state', spaceId: SPACE, name, on: true }]);
    });

    it('records a first switch to off, so a later seed cannot turn it on', () => {
      const { owner, guest } = owned();
      handleSetSpaceSwitch(owner, name, false);
      expect(spaceSwitches.get(SPACE)?.[name]).toBe(false);
      expect(guest.fake.of('space-switch-state')).toHaveLength(1);

      handleSeedModeration(owner, seed({ [name]: true }));
      expect(switchOn(SPACE, name)).toBe(false);
    });

    it("is restored from the owner's seed only without a record, and broadcast only when on", () => {
      const { owner, guest } = owned();
      handleSeedModeration(guest, seed({ [name]: true }));
      expect(spaceSwitches.has(SPACE)).toBe(false);

      handleSeedModeration(owner, seed({ [name]: true }));
      expect(switchOn(SPACE, name)).toBe(true);
      expect(guest.fake.of('space-switch-state')).toEqual([{ type: 'space-switch-state', spaceId: SPACE, name, on: true }]);

      handleSeedModeration(owner, seed({ [name]: false }));
      expect(switchOn(SPACE, name)).toBe(true);
    });

    it('is recorded off, silently, from a seed that leaves it out', () => {
      const { owner, guest } = owned();
      handleSeedModeration(owner, seed({}));
      expect(spaceSwitches.get(SPACE)?.[name]).toBe(false);
      expect(guest.fake.of('space-switch-state')).toEqual([]);
    });
  });
});

describe("after a restart, the owner's seed", () => {
  /** A member's own client rejoining, carrying the owner it saved, as every join does. */
  const rejoin = (name: string, userId = `user-${name}`, ownerId = 'user-owner'): { conn: ReturnType<typeof deliverJoin>; fake: FakeSocket } => {
    const fake = new FakeSocket();
    const conn = deliverJoin(fake as unknown as WebSocket, {
      type: 'join', spaceId: SPACE, room: null, nameBox: nameBoxOf(name), userId,
      rooms: TEST_ROOMS, ownerId,
    });
    return { conn, fake };
  };
  const seed = { type: 'seed-moderation', switches: { locked: true }, fallbackUrls: [] };

  it('readmits a member who was inside the locked Space when the server restarted, once the owner is back first', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', null);
    member('bob', null);
    handleSetSpaceSwitch(owner, 'locked', true);

    resetState(); // the server restarts; every client reconnects
    const back = rejoin('owner');
    deliver(back.conn!, { ...seed, bannedUsers: [] });
    const bob = rejoin('bob');

    expect(bob.fake.first('join-denied')?.reason).toBeUndefined();
  });

  it('refuses a newcomer once the roster window after the seed has passed', () => {
    vi.useFakeTimers();
    try {
      spaceOwners.set(SPACE, 'user-owner');
      const back = rejoin('owner');
      deliver(back.conn!, { ...seed, bannedUsers: [] });
      vi.advanceTimersByTime(ROSTER_EXPIRY_MS);
      expect(rejoin('eve').fake.first('join-denied')?.reason).toBe('space-locked');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a lock the owner sets live no window, even inside the seeded one', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const back = rejoin('owner');
    deliver(back.conn!, { ...seed, bannedUsers: [] });
    handleSetSpaceSwitch(back.conn!, 'locked', false);
    handleSetSpaceSwitch(back.conn!, 'locked', true);
    expect(rejoin('eve').fake.first('join-denied')?.reason).toBe('space-locked');
  });

  it('closes a banned member who got back in before the owner re-seeded the ban', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', null);
    member('mallory', null);
    handleBanUser(owner, 'user-mallory');

    resetState(); // the server restarts; mallory, back with the invite code, is first in
    const OWNER_KEY = 'o'.repeat(43);
    const mallory = rejoin('mallory', undefined, OWNER_KEY);
    const back = rejoin('owner', OWNER_KEY, OWNER_KEY);
    deliver(back.conn!, { ...seed, switches: {}, bannedUsers: [{ userId: 'user-mallory', nameBox: '' }] });

    expect(spaceBans.get(SPACE)?.has('user-mallory')).toBe(true);
    expect(mallory.fake.closedWith).toBe(4000);
    expect(back.fake.of('space-peer-remove')).toEqual([{ type: 'space-peer-remove', userId: 'user-mallory' }]);
  });
});

describe('Space move', () => {
  const WRAP = 'C'.repeat(80);
  const MID = 'move-1';
  const OWNER = testIdentity();
  const SIG = OWNER.sign(moveStatement(SPACE));
  const moveFor = (sessions: Member[], sig = SIG) => ({
    type: 'move-space',
    mid: MID,
    box: TEST_BOX,
    keys: Object.fromEntries(sessions.map((s) => [s.peer.id, WRAP])),
    sig,
  });
  const ownerJoins = (): Member => {
    spaceOwners.set(SPACE, OWNER.userId);
    return member('owner', 'general', SPACE, OWNER.userId);
  };
  const refusedJoin = (userId: string, ownerId?: string): FakeSocket => {
    const fake = new FakeSocket();
    const refused = deliverJoin(fake as unknown as WebSocket, { type: 'join', spaceId: SPACE, room: null, userId, rooms: TEST_ROOMS, ownerId });
    expect(refused).toBeNull();
    return fake;
  };

  it("relays each other session its own key alone with the owner's signature, then refuses every join, the owner's included", () => {
    const owner = ownerJoins();
    const bob = member('bob', null);
    const cy = member('cy', 'lounge');
    const unkeyed = member('dee');

    deliver(owner, moveFor([owner, bob, cy]));

    expect(bob.fake.of('space-moved')).toEqual([
      { type: 'space-moved', from: owner.peer.id, userId: OWNER.userId, mid: MID, box: TEST_BOX, keys: { [bob.peer.id]: WRAP }, sig: SIG },
    ]);
    expect(cy.fake.first('space-moved')?.keys).toEqual({ [cy.peer.id]: WRAP });
    expect(unkeyed.fake.has('space-moved')).toBe(false);
    expect(owner.fake.has('space-moved')).toBe(false);

    for (const userId of [OWNER.userId, 'user-eve']) {
      expect(refusedJoin(userId).first('join-denied')).toEqual({ type: 'join-denied', spaceId: SPACE, reason: 'space-moved', ownerId: OWNER.userId, sig: SIG });
    }
  });

  it('is a silent no-op from anyone but the owner, unsigned, or signed for another Space, and happens once', () => {
    const owner = ownerJoins();
    const bob = member('bob');

    deliver(bob, moveFor([owner]));
    deliver(owner, moveFor([bob], ''));
    deliver(owner, moveFor([bob], testIdentity().sign(moveStatement(SPACE))));
    deliver(owner, moveFor([bob], OWNER.sign(moveStatement('other-space'))));
    expect(owner.fake.sent).toEqual([]);
    expect(bob.fake.has('space-moved')).toBe(false);
    expect(spaceMoved.size).toBe(0);

    deliver(owner, moveFor([bob]));
    deliver(owner, moveFor([bob]));
    expect(bob.fake.of('space-moved')).toHaveLength(1);
  });

  it('an owner alone still closes the old Space', () => {
    deliver(ownerJoins(), moveFor([]));
    expect(refusedJoin('user-eve').first('join-denied')?.reason).toBe('space-moved');
  });
});

describe('the owner ledger', () => {
  const owner = testIdentity();
  const signed = (body: Omit<SpaceLedger, 'sig'>, by = owner, spaceId = SPACE): SpaceLedger => ({ ...body, sig: by.sign(ledgerStatement(spaceId, body)) });
  const ledger = (rev: number, over: Partial<Omit<SpaceLedger, 'sig'>> = {}) =>
    signed({ gen: 0, rev, hosts: [], bans: [], switches: { locked: false, sharedFoldersOff: false, spaceChatOff: false }, ...over });
  const owned = () => {
    spaceOwners.set(SPACE, owner.userId);
    return { boss: member('boss', null, SPACE, owner.userId), guest: member('guest', null), eve: member('eve', null) };
  };

  it("adopts the owner's ledger, expelling a newly banned member and telling the Space", () => {
    const { boss, guest, eve } = owned();
    const next = ledger(1, { bans: [{ userId: 'user-eve', nameBox: TEST_BOX }], switches: { locked: false, sharedFoldersOff: false, spaceChatOff: true } });
    deliver(boss, { type: 'set-ledger', ledger: next });

    expect(spaceLedgers.get(SPACE)).toEqual(next);
    expect(eve.fake.closedWith).not.toBeNull();
    expect(guest.fake.first('ban-state')?.bannedUsers).toEqual([{ userId: 'user-eve', nameBox: TEST_BOX }]);
    expect(guest.fake.of('space-switch-state')).toEqual([{ type: 'space-switch-state', spaceId: SPACE, name: 'spaceChatOff', on: true }]);
    expect(guest.fake.first('ledger-state')).toEqual({ type: 'ledger-state', spaceId: SPACE, ledger: next });
  });

  it('refuses a forged, foreign, other-generation or not-newer ledger', () => {
    const { boss } = owned();
    deliver(boss, { type: 'set-ledger', ledger: ledger(5) });
    const forged = signed({ gen: 0, rev: 6, hosts: [], bans: [], switches: {} }, testIdentity());
    const foreign = signed({ gen: 0, rev: 6, hosts: [], bans: [], switches: {} }, owner, 'space-other');
    const laterGen = signed({ gen: 1, rev: 6, hosts: [], bans: [], switches: {} });
    for (const refused of [forged, foreign, laterGen, ledger(5), ledger(4)]) deliver(boss, { type: 'set-ledger', ledger: refused });
    expect(spaceLedgers.get(SPACE)?.rev).toBe(5);
  });

  it("takes a member's re-seed on the owner's signature alone, but a live write only from the owner", () => {
    const { guest } = owned();
    deliver(guest, { type: 'set-ledger', ledger: ledger(1) });
    expect(spaceLedgers.has(SPACE)).toBe(false);
    deliver(guest, { type: 'seed-ledger', ledger: ledger(1) });
    expect(spaceLedgers.get(SPACE)?.rev).toBe(1);
  });

  it('opens the lock grace on a re-seed that locks, and a live write ends it', () => {
    const { boss, guest } = owned();
    deliver(guest, { type: 'seed-ledger', ledger: ledger(1, { switches: { locked: true } }) });
    expect(switchOn(SPACE, 'locked')).toBe(true);
    expect(spaceLockGrace.has(SPACE)).toBe(true);
    deliver(boss, { type: 'set-ledger', ledger: ledger(2, { switches: { locked: false } }) });
    deliver(boss, { type: 'set-ledger', ledger: ledger(3, { switches: { locked: true } }) });
    expect(switchOn(SPACE, 'locked')).toBe(true);
    expect(spaceLockGrace.has(SPACE)).toBe(false);
  });

  it('is in every fresh welcome, null while none is held', () => {
    const { boss } = owned();
    const before = new FakeSocket();
    deliverJoin(before as unknown as WebSocket, { type: 'join', spaceId: SPACE, room: null, nameBox: nameBoxOf('cy'), userId: 'user-cy', rooms: TEST_ROOMS });
    expect(before.first('welcome')?.ledger).toBeNull();

    deliver(boss, { type: 'set-ledger', ledger: ledger(1) });
    const after = new FakeSocket();
    deliverJoin(after as unknown as WebSocket, { type: 'join', spaceId: SPACE, room: null, nameBox: nameBoxOf('dee'), userId: 'user-dee', rooms: TEST_ROOMS });
    expect(after.first('welcome')?.ledger).toEqual(ledger(1));
  });
});
