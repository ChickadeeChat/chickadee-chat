import { describe, expect, it } from 'vitest';
import {
  MAX_ROOMS,
  bumpRateWindow,
  canModerate,
  evaluateIdentityClaim,
  evaluateJoinGate,
  evaluateRoomEntry,
  evaluateRoomsUpdate,
  evaluateSpaceCapacity,
  evaluateSpotlightClaim,
  planLruEvictions,
  resolveClientIp,
  sanitizeJoinRequest,
  sanitizeRoomList,
  shouldAdoptSeed,
  type ModAction,
} from './logic';

describe('evaluateSpotlightClaim', () => {
  it('grants a free slot', () => {
    expect(evaluateSpotlightClaim(undefined, 'a', false)).toEqual({ grant: true });
  });

  it('grants a re-claim by the current holder (kind switch)', () => {
    expect(evaluateSpotlightClaim({ holderId: 'a', kind: 'screen' }, 'a', false)).toEqual({ grant: true });
  });

  it('blocks a non-force claim against another holder, reporting them', () => {
    expect(evaluateSpotlightClaim({ holderId: 'a', kind: 'camera' }, 'b', false)).toEqual({
      grant: false,
      busyHolderId: 'a',
    });
  });

  it('grants a force claim (take-over) against another holder', () => {
    expect(evaluateSpotlightClaim({ holderId: 'a', kind: 'screen' }, 'b', true)).toEqual({ grant: true });
  });
});

describe('bumpRateWindow', () => {
  it('starts a fresh window and counts the message', () => {
    const { window, limited } = bumpRateWindow(undefined, 1_000, 3, 1_000);
    expect(window).toEqual({ count: 1, resetAt: 2_000 });
    expect(limited).toBe(false);
  });

  it('flags the message that exceeds the limit inside one window', () => {
    let w = bumpRateWindow(undefined, 0, 2, 1_000);
    w = bumpRateWindow(w.window, 10, 2, 1_000);
    expect(w.limited).toBe(false);
    w = bumpRateWindow(w.window, 20, 2, 1_000);
    expect(w.limited).toBe(true);
  });

  it('resets the count once the window lapses', () => {
    let w = bumpRateWindow(undefined, 0, 1, 1_000);
    w = bumpRateWindow(w.window, 500, 1, 1_000);
    expect(w.limited).toBe(true);
    w = bumpRateWindow(w.window, 1_500, 1, 1_000);
    expect(w.limited).toBe(false);
    expect(w.window.resetAt).toBe(2_500);
  });
});

describe('sanitizeJoinRequest', () => {
  it('rejects a join without a usable spaceId', () => {
    expect(sanitizeJoinRequest({ spaceId: '', userId: 'u' })).toBeNull();
  });

  it('clamps oversized ids and passes rooms through', () => {
    const rooms = [{ id: 'lounge', label: 'Lounge', icon: 'sofa' }];
    const s = sanitizeJoinRequest({ spaceId: 'x'.repeat(500), userId: 'u', room: 'lounge', rooms });
    expect(s).not.toBeNull();
    expect(s!.spaceId.length).toBeLessThanOrEqual(128);
    expect(s!.room).toBe('lounge');
    expect(s!.joinRooms).toEqual(rooms);
  });

  it('treats a missing/empty room as no-room and a missing rooms list as empty', () => {
    const s = sanitizeJoinRequest({ spaceId: 's', userId: 'u' });
    expect(s).toEqual({ spaceId: 's', userId: 'u', room: null, joinRooms: [] });
    expect(sanitizeJoinRequest({ spaceId: 's', userId: 'u', room: '' })!.room).toBeNull();
  });
});

describe('evaluateJoinGate', () => {
  const base = { isBanned: false, spaceLocked: false, isOwner: false, knownToPresence: false };

  it('admits by default', () => {
    expect(evaluateJoinGate(base)).toBe('ok');
  });

  it('rejects banned users, and ban beats lock', () => {
    expect(evaluateJoinGate({ ...base, isBanned: true })).toBe('banned');
    expect(evaluateJoinGate({ ...base, isBanned: true, spaceLocked: true })).toBe('banned');
    // A banned owner/roster member is still banned (unban is the recovery path).
    expect(evaluateJoinGate({ ...base, isBanned: true, isOwner: true, knownToPresence: true })).toBe('banned');
  });

  it('locked space blocks newcomers only', () => {
    expect(evaluateJoinGate({ ...base, spaceLocked: true })).toBe('space-locked');
    expect(evaluateJoinGate({ ...base, spaceLocked: true, isOwner: true })).toBe('ok');
    expect(evaluateJoinGate({ ...base, spaceLocked: true, knownToPresence: true })).toBe('ok');
  });
});

describe('evaluateRoomEntry', () => {
  const base = { locked: false, isOwner: false, memberCount: 0, cap: 8 };

  it('admits into an open, non-full room', () => {
    expect(evaluateRoomEntry(base)).toBe('ok');
    expect(evaluateRoomEntry({ ...base, memberCount: 7 })).toBe('ok');
  });

  it('locked room blocks non-owners; lock beats full', () => {
    expect(evaluateRoomEntry({ ...base, locked: true })).toBe('room-locked');
    expect(evaluateRoomEntry({ ...base, locked: true, memberCount: 8 })).toBe('room-locked');
  });

  it('owner bypasses the lock but never the capacity cap', () => {
    expect(evaluateRoomEntry({ ...base, locked: true, isOwner: true })).toBe('ok');
    expect(evaluateRoomEntry({ ...base, locked: true, isOwner: true, memberCount: 8 })).toBe('full');
    expect(evaluateRoomEntry({ ...base, isOwner: true, memberCount: 8 })).toBe('full');
  });
});

describe('canModerate', () => {
  const ALL_ACTIONS: ModAction[] = ['kick-room', 'kick-space', 'ban', 'unban', 'lock-room', 'lock-space', 'transfer', 'set-fallbacks', 'mute-soundboard', 'disable-room-soundboard'];
  const nobody = { isOwner: false, isModerator: false, targetInActorRoom: true, targetIsOwner: false, targetIsSelf: false };
  const owner = { ...nobody, isOwner: true };
  const mod = { ...nobody, isModerator: true };

  it('denies every action to a plain member', () => {
    for (const action of ALL_ACTIONS) {
      expect(canModerate(action, nobody)).toBe(false);
    }
  });

  it('lets only the owner set the Space backup servers, never a room moderator', () => {
    // The list decides where every member's client connects on failover, so it
    // is owner-grade like ban/lock-space, not moderator-grade like lock-room.
    expect(canModerate('set-fallbacks', owner)).toBe(true);
    expect(canModerate('set-fallbacks', mod)).toBe(false);
    expect(canModerate('set-fallbacks', nobody)).toBe(false);
  });

  it('grants the owner everything (targets included), except acting on self', () => {
    for (const action of ALL_ACTIONS) {
      expect(canModerate(action, owner)).toBe(true);
    }
    expect(canModerate('kick-room', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('kick-space', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('ban', { ...owner, targetIsSelf: true })).toBe(false);
  });

  it('lets the owner act across rooms', () => {
    expect(canModerate('kick-room', { ...owner, targetInActorRoom: false })).toBe(true);
    expect(canModerate('kick-space', { ...owner, targetInActorRoom: false })).toBe(true);
    expect(canModerate('ban', { ...owner, targetInActorRoom: false })).toBe(true);
  });

  it('limits a moderator to the room-scoped actions', () => {
    expect(canModerate('kick-room', mod)).toBe(true);
    expect(canModerate('lock-room', mod)).toBe(true);
    expect(canModerate('mute-soundboard', mod)).toBe(true);
    expect(canModerate('disable-room-soundboard', mod)).toBe(true);
    expect(canModerate('kick-space', mod)).toBe(false);
    expect(canModerate('ban', mod)).toBe(false);
    expect(canModerate('unban', mod)).toBe(false);
    expect(canModerate('lock-space', mod)).toBe(false);
    expect(canModerate('transfer', mod)).toBe(false);
  });

  it('treats a soundboard mute as targeted, so self and the owner are out of reach', () => {
    // Untargeted in the matrix it would let a moderator mute the owner, and
    // anyone mute themselves into a state only someone else can undo.
    expect(canModerate('mute-soundboard', { ...mod, targetIsSelf: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...mod, targetIsOwner: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...mod, targetInActorRoom: false })).toBe(false);
  });

  it('confines a moderator kick to their own room and shields the owner', () => {
    expect(canModerate('kick-room', { ...mod, targetInActorRoom: false })).toBe(false);
    expect(canModerate('kick-room', { ...mod, targetIsOwner: true })).toBe(false);
    expect(canModerate('kick-room', { ...mod, targetIsSelf: true })).toBe(false);
  });

  it('an owner who is also the derived moderator keeps full owner power', () => {
    const both = { ...owner, isModerator: true };
    expect(canModerate('ban', both)).toBe(true);
    expect(canModerate('kick-room', { ...both, targetInActorRoom: false })).toBe(true);
  });
});

describe('sanitizeRoomList', () => {
  it('passes a normal list through', () => {
    expect(sanitizeRoomList([{ id: 'lounge', label: 'Lounge', icon: 'sofa' }])).toEqual([
      { id: 'lounge', label: 'Lounge', icon: 'sofa' },
    ]);
  });

  it('returns [] for non-arrays and drops malformed entries', () => {
    expect(sanitizeRoomList(undefined)).toEqual([]);
    expect(sanitizeRoomList('rooms')).toEqual([]);
    expect(sanitizeRoomList([null, 42, {}, { id: '' }])).toEqual([]);
  });

  it('falls back label to id, clamps fields, de-dupes by id, keeps createdBy', () => {
    const [a, b] = sanitizeRoomList([
      { id: 'a', label: '', icon: 7, createdBy: 'uid-1' },
      { id: 'x'.repeat(500), label: 'y'.repeat(500), icon: 'sofa' },
      { id: 'a', label: 'dup' },
    ]);
    expect(a).toEqual({ id: 'a', label: 'a', icon: '', createdBy: 'uid-1' });
    expect(b!.id).toHaveLength(128);
    expect(b!.label).toHaveLength(32);
    expect(sanitizeRoomList([{ id: 'a' }, { id: 'a' }])).toHaveLength(1);
  });

  it('caps the list at MAX_ROOMS', () => {
    const flood = Array.from({ length: MAX_ROOMS + 10 }, (_, i) => ({ id: `r${i}`, label: 'R', icon: 'i' }));
    expect(sanitizeRoomList(flood)).toHaveLength(MAX_ROOMS);
  });
});

describe('evaluateRoomsUpdate', () => {
  const unstamped = { id: 'general', label: 'General', icon: 'chat' };
  const mine = { id: 'my-room', label: 'My Room', icon: 'sofa', createdBy: 'me' };
  const theirs = { id: 'their-room', label: 'Their Room', icon: 'dice', createdBy: 'them' };

  it('owner may add/rename/remove anything', () => {
    const d = evaluateRoomsUpdate([unstamped, theirs], [{ ...unstamped, label: 'Renamed' }, { id: 'new', label: 'New', icon: 'i' }], true, 'owner');
    expect(d.ok).toBe(true);
    if (d.ok) {
      expect(d.rooms.map((r) => r.id)).toEqual(['general', 'new']);
      expect(d.rooms[1]!.createdBy).toBe('owner');
    }
  });

  it('non-owner may add one room, stamped with THEIR id (anti-tamper)', () => {
    const d = evaluateRoomsUpdate([unstamped], [unstamped, { id: 'new', label: 'New', icon: 'i', createdBy: 'spoofed' }], false, 'me');
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.rooms.find((r) => r.id === 'new')!.createdBy).toBe('me');
  });

  it('non-owner may not hold a second created room, but delete-then-create in one update is fine', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, mine, { id: 'second', label: 'S', icon: 'i' }], false, 'me').ok).toBe(false);
    const swap = evaluateRoomsUpdate([unstamped, mine], [unstamped, { id: 'second', label: 'S', icon: 'i' }], false, 'me');
    expect(swap.ok).toBe(true);
  });

  it('non-owner may rename/remove only their own room', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, { ...mine, label: 'Renamed' }], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped], false, 'me').ok).toBe(true);
    // Legacy (unstamped) and other-created rooms are untouchable.
    expect(evaluateRoomsUpdate([unstamped, mine], [{ ...unstamped, label: 'Hax' }, mine], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([unstamped, mine], [mine], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, icon: 'other' }], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([theirs], [], false, 'me').ok).toBe(false);
  });

  it('surviving rooms keep their CURRENT createdBy regardless of what the sender claims', () => {
    const d = evaluateRoomsUpdate([theirs, mine], [{ ...theirs, createdBy: 'me' }, mine], false, 'me');
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.rooms.find((r) => r.id === 'their-room')!.createdBy).toBe('them');
    // ...and an unstamped room can't be given a creator after the fact.
    const d2 = evaluateRoomsUpdate([unstamped], [{ ...unstamped, createdBy: 'me' }], false, 'me');
    expect(d2.ok).toBe(true);
    if (d2.ok) expect(d2.rooms[0]!.createdBy).toBeUndefined();
  });

  it('a no-change update and pure reordering are always ok', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, mine], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([unstamped, mine], [mine, unstamped], false, 'me').ok).toBe(true);
  });

  it('an anonymous (empty-userId) non-owner can change nothing', () => {
    expect(evaluateRoomsUpdate([unstamped], [unstamped, { id: 'new', label: 'N', icon: 'i' }], false, '').ok).toBe(false);
    expect(evaluateRoomsUpdate([unstamped], [], false, '').ok).toBe(false);
  });
});

describe('shouldAdoptSeed', () => {
  it('adopts only the parts the server has no record of', () => {
    expect(shouldAdoptSeed({ hasBanRecord: false, hasLockRecord: false, hasFallbackRecord: false, hasNameRecord: false }))
      .toEqual({ adoptBans: true, adoptLock: true, adoptFallbacks: true, adoptName: true });
    expect(shouldAdoptSeed({ hasBanRecord: true, hasLockRecord: false, hasFallbackRecord: true, hasNameRecord: true }))
      .toEqual({ adoptBans: false, adoptLock: true, adoptFallbacks: false, adoptName: false });
    expect(shouldAdoptSeed({ hasBanRecord: false, hasLockRecord: true, hasFallbackRecord: false, hasNameRecord: true }))
      .toEqual({ adoptBans: true, adoptLock: false, adoptFallbacks: true, adoptName: false });
    expect(shouldAdoptSeed({ hasBanRecord: true, hasLockRecord: true, hasFallbackRecord: true, hasNameRecord: true }))
      .toEqual({ adoptBans: false, adoptLock: false, adoptFallbacks: false, adoptName: false });
  });

  it('adopts fallbacks and the name when a pre-update client omits them, so the other parts still restore', () => {
    expect(shouldAdoptSeed({ hasBanRecord: true, hasLockRecord: true }))
      .toEqual({ adoptBans: false, adoptLock: false, adoptFallbacks: true, adoptName: true });
  });

  it('leaves a recorded name alone, so a stale seed cannot undo a live rename', () => {
    expect(shouldAdoptSeed({ hasBanRecord: false, hasLockRecord: false, hasNameRecord: true }).adoptName)
      .toBe(false);
  });
});

describe('evaluateIdentityClaim', () => {
  const TOKEN = 'a'.repeat(36);
  const OTHER = 'b'.repeat(36);

  it('adopts a presented token when the userId is unbound', () => {
    expect(evaluateIdentityClaim({ stored: undefined, presented: TOKEN })).toEqual({
      verdict: 'adopt',
      token: TOKEN,
    });
  });

  it('accepts the matching token once bound', () => {
    expect(evaluateIdentityClaim({ stored: TOKEN, presented: TOKEN })).toEqual({ verdict: 'ok' });
  });

  it('denies a different token for a bound userId — the impersonation case', () => {
    expect(evaluateIdentityClaim({ stored: TOKEN, presented: OTHER })).toEqual({ verdict: 'deny' });
  });

  it('denies a bound userId claimed with no token at all', () => {
    // An attacker who simply omits the field must not slip past the binding.
    expect(evaluateIdentityClaim({ stored: TOKEN, presented: null })).toEqual({ verdict: 'deny' });
  });

  it('leaves an unbound userId unbound when no token is presented', () => {
    // Back-compat: a pre-update client gets no protection, but must still join.
    // Critically it does NOT bind — every such client presents the same absent
    // token, so binding would authenticate nobody while locking out the real user.
    expect(evaluateIdentityClaim({ stored: undefined, presented: null })).toEqual({ verdict: 'ok' });
  });

  it('binds first-claim-wins, so a later claimant with their own token is denied', () => {
    const first = evaluateIdentityClaim({ stored: undefined, presented: TOKEN });
    expect(first).toEqual({ verdict: 'adopt', token: TOKEN });
    const stored = first.verdict === 'adopt' ? first.token : undefined;
    expect(evaluateIdentityClaim({ stored, presented: OTHER })).toEqual({ verdict: 'deny' });
    expect(evaluateIdentityClaim({ stored, presented: TOKEN })).toEqual({ verdict: 'ok' });
  });
});

describe('planLruEvictions', () => {
  it('evicts nothing while at or under the cap', () => {
    expect(planLruEvictions(['a', 'b'], 2, 2)).toEqual([]);
    expect(planLruEvictions(['a'], 1, 5)).toEqual([]);
    expect(planLruEvictions([], 0, 5)).toEqual([]);
  });

  it('evicts exactly the excess, oldest first', () => {
    // Map iteration is insertion order, so the head of the list is the LRU end.
    expect(planLruEvictions(['a', 'b', 'c', 'd'], 4, 2)).toEqual(['a', 'b']);
  });

  it('skips non-evictable keys and keeps walking down the list', () => {
    // A Space occupied for days receives no new joins, so it drifts to the
    // oldest end while very much alive — it must be passed over, not dropped.
    const live = new Set(['a', 'b']);
    expect(planLruEvictions(['a', 'b', 'c', 'd'], 4, 2, (k) => !live.has(k))).toEqual(['c', 'd']);
  });

  it('stays over cap rather than evicting live entries when nothing is evictable', () => {
    expect(planLruEvictions(['a', 'b', 'c'], 3, 1, () => false)).toEqual([]);
  });

  it('does not mutate or consume the caller list beyond the excess', () => {
    const keys = ['a', 'b', 'c'];
    expect(planLruEvictions(keys, 3, 2)).toEqual(['a']);
    expect(keys).toEqual(['a', 'b', 'c']);
  });
});

describe('resolveClientIp', () => {
  it('falls back to the socket address with no proxy header', () => {
    expect(resolveClientIp(undefined, '203.0.113.7')).toBe('203.0.113.7');
  });

  it('takes the LAST forwarded hop — the only one the proxy vouches for', () => {
    // A client that forges its own x-forwarded-for only pollutes earlier
    // entries; the proxy appends what it actually observed.
    expect(resolveClientIp('198.51.100.9, 203.0.113.7', '10.0.0.1')).toBe('203.0.113.7');
  });

  it('handles a single forwarded hop and surrounding whitespace', () => {
    expect(resolveClientIp('  203.0.113.7  ', '10.0.0.1')).toBe('203.0.113.7');
  });

  it('ignores an empty or malformed header rather than attributing to it', () => {
    expect(resolveClientIp('', '10.0.0.1')).toBe('10.0.0.1');
    expect(resolveClientIp('  ,  ', '10.0.0.1')).toBe('10.0.0.1');
  });

  it('buckets connections with no resolvable address together', () => {
    expect(resolveClientIp(undefined, undefined)).toBe('unknown');
  });
});

describe('evaluateSpaceCapacity', () => {
  it('admits while under cap', () => {
    expect(evaluateSpaceCapacity({ memberCount: 3, alreadyMember: false, cap: 8 })).toBe('ok');
  });

  it('rejects a newcomer at cap', () => {
    expect(evaluateSpaceCapacity({ memberCount: 8, alreadyMember: false, cap: 8 })).toBe('space-full');
  });

  it('always readmits an existing member at cap — the reconnect-vs-ghost race', () => {
    // A reconnecting member still occupies a slot via their half-open ghost, so
    // counting them against the cap would lock them out of their own Space.
    expect(evaluateSpaceCapacity({ memberCount: 8, alreadyMember: true, cap: 8 })).toBe('ok');
  });
});
