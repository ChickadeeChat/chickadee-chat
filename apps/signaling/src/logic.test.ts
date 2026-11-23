import { describe, expect, it } from 'vitest';
import { sanitizeRoomList } from '@chickadee/shared';
import {
  addressKey,
  bumpRateWindow,
  evaluateJoinGate,
  evaluateRoomsUpdate,
  evaluateSpaceCapacity,
  evaluateSpotlightClaim,
  isLoopbackAddress,
  planLruEvictions,
  resolveClientIp,
  whisperRecipients,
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

  it('charges a cost when given one', () => {
    const w = bumpRateWindow(undefined, 0, 100, 1_000, 60);
    expect(bumpRateWindow(w.window, 10, 100, 1_000, 40).limited).toBe(false);
    expect(bumpRateWindow(w.window, 20, 100, 1_000, 1).limited).toBe(true);
  });
});

describe('evaluateJoinGate', () => {
  const base = { moved: false, isBanned: false, spaceLocked: false, isOwner: false, knownToPresence: false };

  it('admits by default', () => {
    expect(evaluateJoinGate(base)).toBe('ok');
  });

  it('a moved Space refuses everyone, the owner and roster included, before any ban', () => {
    expect(evaluateJoinGate({ ...base, moved: true })).toBe('space-moved');
    expect(evaluateJoinGate({ ...base, moved: true, isOwner: true, knownToPresence: true })).toBe('space-moved');
    expect(evaluateJoinGate({ ...base, moved: true, isBanned: true })).toBe('space-moved');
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

describe('evaluateRoomsUpdate', () => {
  const unstamped = { id: 'general', box: 'General' };
  const mine = { id: 'my-room', box: 'My Room', createdBy: 'me' };
  const theirs = { id: 'their-room', box: 'QUJF'.repeat(12), createdBy: 'them' };

  it('owner may add/rename/remove anything', () => {
    const d = evaluateRoomsUpdate([unstamped, theirs], [{ ...unstamped, box: 'Renamed' }, { id: 'new', box: 'New' }], true, 'owner');
    expect(d.ok).toBe(true);
    if (d.ok) {
      expect(d.rooms.map((r) => r.id)).toEqual(['general', 'new']);
      expect(d.rooms[1]!.createdBy).toBe('owner');
    }
  });

  it('non-owner may add one room, stamped with THEIR id (anti-tamper)', () => {
    const d = evaluateRoomsUpdate([unstamped], [unstamped, { id: 'new', box: 'New', createdBy: 'spoofed' }], false, 'me');
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.rooms.find((r) => r.id === 'new')!.createdBy).toBe('me');
  });

  it('non-owner may not hold a second created room, but delete-then-create in one update is fine', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, mine, { id: 'second', box: 'S' }], false, 'me').ok).toBe(false);
    const swap = evaluateRoomsUpdate([unstamped, mine], [unstamped, { id: 'second', box: 'S' }], false, 'me');
    expect(swap.ok).toBe(true);
  });

  it('non-owner may re-seal (rename) or remove only their own room', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, { ...mine, box: 'Renamed' }], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped], false, 'me').ok).toBe(true);
    // Legacy (unstamped) and other-created rooms are untouchable.
    expect(evaluateRoomsUpdate([unstamped, mine], [{ ...unstamped, box: 'Hax' }, mine], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([unstamped, mine], [mine], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, box: 'other' }], false, 'me').ok).toBe(false);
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

  it('room order belongs to the owner: a no-change update is ok, a non-owner reorder is not', () => {
    expect(evaluateRoomsUpdate([unstamped, mine], [unstamped, mine], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([unstamped, mine], [mine, unstamped], false, 'me').ok).toBe(false);
    const d = evaluateRoomsUpdate([unstamped, mine], [mine, unstamped], true, 'owner');
    expect(d.ok && d.rooms.map((r) => r.id)).toEqual(['my-room', 'general']);
    const swap = evaluateRoomsUpdate([unstamped, mine], [unstamped, { id: 'second', box: 'S' }], false, 'me');
    expect(swap.ok).toBe(true);
  });

  it('an anonymous (empty-userId) non-owner can change nothing', () => {
    expect(evaluateRoomsUpdate([unstamped], [unstamped, { id: 'new', box: 'N' }], false, '').ok).toBe(false);
    expect(evaluateRoomsUpdate([unstamped], [], false, '').ok).toBe(false);
  });

  it('governs the user limit like the name: only on a room the sender owns', () => {
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, userLimit: 2 }], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([{ ...theirs, userLimit: 2 }], [theirs], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([mine], [{ ...mine, userLimit: 2 }], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, userLimit: 2 }], true, 'owner').ok).toBe(true);
  });

  it('governs the feature switches the same way, reading a reordered list as no change', () => {
    const quiet = { ...theirs, featuresOff: ['chat' as const, 'reactions' as const] };
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, featuresOff: ['chat'] }], false, 'me').ok).toBe(false);
    expect(evaluateRoomsUpdate([quiet], [theirs], false, 'me').ok).toBe(false);
    // Parse hands it the list in canonical order.
    expect(evaluateRoomsUpdate([quiet], sanitizeRoomList([{ ...theirs, featuresOff: ['reactions', 'chat'] }]), false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([mine], [{ ...mine, featuresOff: ['soundboard'] }], false, 'me').ok).toBe(true);
    expect(evaluateRoomsUpdate([theirs], [{ ...theirs, featuresOff: ['soundboard'] }], true, 'owner').ok).toBe(true);
  });

  it('reports the rooms an accepted update deleted, so their sessions can be emptied', () => {
    const d = evaluateRoomsUpdate([unstamped, theirs, mine], [mine], true, 'owner');
    expect(d.ok && d.removed).toEqual(['general', 'their-room']);
    const unchanged = evaluateRoomsUpdate([unstamped], [unstamped], true, 'owner');
    expect(unchanged.ok && unchanged.removed).toEqual([]);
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
    // oldest end while very much alive: it must be passed over, not dropped.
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

describe('addressKey', () => {
  it('keeps an IPv4 address, and reads an IPv4-mapped one as its IPv4', () => {
    expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(addressKey('unknown')).toBe('unknown');
  });

  it('reads every spelling of an IPv6 address by its /64', () => {
    for (const address of ['2001:db8:1:2::1', '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:DB8:1:2::ffff', '2001:db8:1:2::1%eth0']) {
      expect(addressKey(address), address).toBe('2001:db8:1:2::/64');
    }
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
  });

  it('tells two /64s apart', () => {
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:3::1'));
  });
});

describe('isLoopbackAddress', () => {
  it('accepts the IPv4, IPv6 and mapped loopback forms', () => {
    for (const address of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(isLoopbackAddress(address), address).toBe(true);
  });

  it('refuses everything else, including no address', () => {
    for (const address of [undefined, '', '192.168.1.5', '203.0.113.7', '::ffff:10.0.0.1', '2001:db8::1', '1127.0.0.1']) expect(isLoopbackAddress(address), String(address)).toBe(false);
  });
});

describe('resolveClientIp', () => {
  it('falls back to the socket address with no proxy header', () => {
    expect(resolveClientIp(undefined, '203.0.113.7', true)).toBe('203.0.113.7');
  });

  it('takes the LAST forwarded hop: the only one the proxy vouches for', () => {
    // A client that forges its own x-forwarded-for only pollutes earlier
    // entries; the proxy appends what it actually observed.
    expect(resolveClientIp('198.51.100.9, 203.0.113.7', '10.0.0.1', true)).toBe('203.0.113.7');
  });

  it('handles a single forwarded hop and surrounding whitespace', () => {
    expect(resolveClientIp('  203.0.113.7  ', '10.0.0.1', true)).toBe('203.0.113.7');
  });

  it('ignores an empty or malformed header rather than attributing to it', () => {
    expect(resolveClientIp('', '10.0.0.1', true)).toBe('10.0.0.1');
    expect(resolveClientIp('  ,  ', '10.0.0.1', true)).toBe('10.0.0.1');
  });

  it('ignores the header when no proxy is trusted: the client wrote every hop', () => {
    expect(resolveClientIp('198.51.100.9, 203.0.113.7', '10.0.0.1', false)).toBe('10.0.0.1');
    expect(resolveClientIp(undefined, '10.0.0.1', false)).toBe('10.0.0.1');
  });

  it('buckets connections with no resolvable address together', () => {
    expect(resolveClientIp(undefined, undefined, true)).toBe('unknown');
  });
});

describe('evaluateSpaceCapacity', () => {
  it('admits while under cap', () => {
    expect(evaluateSpaceCapacity({ memberCount: 3, alreadyMember: false, cap: 8 })).toBe('ok');
  });

  it('rejects a newcomer at cap', () => {
    expect(evaluateSpaceCapacity({ memberCount: 8, alreadyMember: false, cap: 8 })).toBe('space-full');
  });

  it('always readmits an existing member at cap: the reconnect-vs-ghost race', () => {
    // A reconnecting member still occupies a slot via their half-open ghost, so
    // counting them against the cap would lock them out of their own Space.
    expect(evaluateSpaceCapacity({ memberCount: 8, alreadyMember: true, cap: 8 })).toBe('ok');
  });
});

describe('whisperRecipients', () => {
  const conn = (id: string, userId: string) => ({ id, peer: { userId } });
  const conns = [conn('s1', 'ada'), conn('s2', 'bob'), conn('s3', 'cy'), conn('s4', 'bob')];

  it('picks every connection of each named member and nobody else', () => {
    expect(whisperRecipients(conns, ['bob', 'cy'], 'ada').map((c) => c.id)).toEqual(['s2', 's3', 's4']);
  });

  it('never delivers to the sender, and skips a name with no connection', () => {
    expect(whisperRecipients(conns, ['ada', 'gus'], 'ada')).toEqual([]);
  });
});
