import { describe, expect, it } from 'vitest';
import {
  MAX_SYNC_FETCHES_PER_PEER,
  advertisedManifestKey,
  SOUNDBOARD_FETCH_CONCURRENCY,
  SOUNDBOARD_REQUEST_CONCURRENCY,
  canFetchMoreFrom,
  canStartFetch,
  canStartRequest,
  nextRequestsToStart,
  planMissingClipFetches,
} from './soundboardSyncPolicy';

const hash1 = '1'.repeat(64);
const hash2 = '2'.repeat(64);
const hash3 = '3'.repeat(64);

/** A peer whose session id and stable userId differ, as they do in reality. */
const peer = (n: string, clips: { hash: string; sizeBytes: number }[]) => ({
  id: `p${n}`,
  userId: `u${n}`,
  soundboardClips: clips,
});

describe('planMissingClipFetches', () => {
  it('returns nothing when there is nothing missing', () => {
    expect(planMissingClipFetches([peer('1', [{ hash: hash1, sizeBytes: 100 }])], new Set([hash1]))).toEqual([]);
  });

  it('requests a missing hash from the peer advertising it', () => {
    expect(planMissingClipFetches([peer('1', [{ hash: hash1, sizeBytes: 100 }])], new Set())).toEqual([
      { toPeerId: 'p1', toUserId: 'u1', clips: [{ hash: hash1, sizeBytes: 100 }] },
    ]);
  });

  it('claims a hash from only the FIRST peer advertising it, never two', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }]), peer('2', [{ hash: hash1, sizeBytes: 100 }])];
    const plan = planMissingClipFetches(peers, new Set());
    expect(plan).toHaveLength(1);
    expect(plan[0].toPeerId).toBe('p1');
  });

  it('groups multiple missing hashes from the same peer into one request', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }, { hash: hash2, sizeBytes: 200 }])];
    const plan = planMissingClipFetches(peers, new Set());
    expect(plan).toHaveLength(1);
    expect(plan[0].clips.map((c) => c.hash).sort()).toEqual([hash1, hash2].sort());
  });

  it('produces separate requests per distinct possessor', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }]), peer('2', [{ hash: hash2, sizeBytes: 200 }])];
    const plan = planMissingClipFetches(peers, new Set());
    expect(plan.map((r) => r.toPeerId).sort()).toEqual(['p1', 'p2']);
  });

  it('excludes already-cached or already-requested hashes', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }, { hash: hash2, sizeBytes: 200 }])];
    const plan = planMissingClipFetches(peers, new Set([hash1]));
    expect(plan).toEqual([{ toPeerId: 'p1', toUserId: 'u1', clips: [{ hash: hash2, sizeBytes: 200 }] }]);
  });

  it('chunks one possessor across multiple requests once over maxHashesPerRequest', () => {
    const peers = [
      peer('1', [
        { hash: hash1, sizeBytes: 100 },
        { hash: hash2, sizeBytes: 200 },
        { hash: hash3, sizeBytes: 300 },
      ]),
    ];
    const plan = planMissingClipFetches(peers, new Set(), 2);
    expect(plan).toHaveLength(2);
    expect(plan[0].clips).toHaveLength(2);
    expect(plan[1].clips).toHaveLength(1);
    expect(plan.every((r) => r.toPeerId === 'p1')).toBe(true);
  });

  it('skips a peer that has exhausted its session fetch budget', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }])];
    const spent = new Map([['u1', MAX_SYNC_FETCHES_PER_PEER]]);
    expect(planMissingClipFetches(peers, new Set(), undefined, spent)).toEqual([]);
  });

  it('budgets by stable userId, so a peer cannot reset it by reconnecting', () => {
    // Same person, brand-new session id after a reconnect.
    const reconnected = { id: 'p1-new-session', userId: 'u1', soundboardClips: [{ hash: hash1, sizeBytes: 100 }] };
    const spent = new Map([['u1', MAX_SYNC_FETCHES_PER_PEER]]);
    expect(planMissingClipFetches([reconnected], new Set(), undefined, spent)).toEqual([]);
  });

  it('falls through to another possessor when the first is over budget', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }]), peer('2', [{ hash: hash1, sizeBytes: 100 }])];
    const spent = new Map([['u1', MAX_SYNC_FETCHES_PER_PEER]]);
    const plan = planMissingClipFetches(peers, new Set(), undefined, spent);
    // An abusive peer must not be able to deny a legitimate one the chance to serve.
    expect(plan).toEqual([{ toPeerId: 'p2', toUserId: 'u2', clips: [{ hash: hash1, sizeBytes: 100 }] }]);
  });

  it('still plans for a peer just under the budget', () => {
    const peers = [peer('1', [{ hash: hash1, sizeBytes: 100 }])];
    const spent = new Map([['u1', MAX_SYNC_FETCHES_PER_PEER - 1]]);
    expect(planMissingClipFetches(peers, new Set(), undefined, spent)).toHaveLength(1);
  });
});

describe('canFetchMoreFrom', () => {
  it('allows an unseen peer', () => {
    expect(canFetchMoreFrom('u1', new Map())).toBe(true);
  });

  it('blocks at and above the cap', () => {
    expect(canFetchMoreFrom('u1', new Map([['u1', MAX_SYNC_FETCHES_PER_PEER]]))).toBe(false);
    expect(canFetchMoreFrom('u1', new Map([['u1', MAX_SYNC_FETCHES_PER_PEER + 10]]))).toBe(false);
  });

  it('tracks peers independently', () => {
    const spent = new Map([['u1', MAX_SYNC_FETCHES_PER_PEER]]);
    expect(canFetchMoreFrom('u2', spent)).toBe(true);
  });

  it('honors a custom cap', () => {
    expect(canFetchMoreFrom('u1', new Map([['u1', 1]]), 2)).toBe(true);
    expect(canFetchMoreFrom('u1', new Map([['u1', 2]]), 2)).toBe(false);
  });
});

describe('canStartFetch', () => {
  it('allows starting under the default concurrency cap', () => {
    expect(canStartFetch(0)).toBe(true);
    expect(canStartFetch(SOUNDBOARD_FETCH_CONCURRENCY - 1)).toBe(true);
  });

  it('blocks at and above the default cap', () => {
    expect(canStartFetch(SOUNDBOARD_FETCH_CONCURRENCY)).toBe(false);
    expect(canStartFetch(SOUNDBOARD_FETCH_CONCURRENCY + 1)).toBe(false);
  });

  it('honors a custom cap', () => {
    expect(canStartFetch(1, 2)).toBe(true);
    expect(canStartFetch(2, 2)).toBe(false);
  });
});

describe('canStartRequest', () => {
  it('allows starting under the default concurrency cap', () => {
    expect(canStartRequest(0)).toBe(true);
    expect(canStartRequest(SOUNDBOARD_REQUEST_CONCURRENCY - 1)).toBe(true);
  });

  it('blocks at and above the default cap', () => {
    expect(canStartRequest(SOUNDBOARD_REQUEST_CONCURRENCY)).toBe(false);
  });
});

describe('nextRequestsToStart', () => {
  const req = (toPeerId: string) => ({
    toPeerId,
    toUserId: `u-${toPeerId}`,
    clips: [{ hash: hash1, sizeBytes: 100 }],
  });

  it('returns an empty array for an empty queue', () => {
    expect(nextRequestsToStart([], new Set())).toEqual([]);
  });

  it('starts up to the concurrency cap when nothing is active', () => {
    const queued = [req('p1'), req('p2'), req('p3')];
    const started = nextRequestsToStart(queued, new Set(), 2);
    expect(started.map((r) => r.toPeerId)).toEqual(['p1', 'p2']);
  });

  it('accounts for already-active peers against the cap', () => {
    const queued = [req('p2'), req('p3')];
    const started = nextRequestsToStart(queued, new Set(['p1']), 2);
    expect(started.map((r) => r.toPeerId)).toEqual(['p2']);
  });

  it('returns empty once already at/above the cap', () => {
    const queued = [req('p3')];
    const started = nextRequestsToStart(queued, new Set(['p1', 'p2']), 2);
    expect(started).toEqual([]);
  });

  it('skips a queued request for a peer that is already active', () => {
    const queued = [req('p1'), req('p2')];
    const started = nextRequestsToStart(queued, new Set(['p1']), 2);
    expect(started.map((r) => r.toPeerId)).toEqual(['p2']);
  });

  it('never starts two queued requests for the same peer in one batch', () => {
    const queued = [req('p1'), req('p1')];
    const started = nextRequestsToStart(queued, new Set(), 5);
    expect(started).toHaveLength(1);
  });
});

describe('advertisedManifestKey', () => {
  // The property this whole helper exists for: presence churn that has nothing
  // to do with the soundboard must NOT look like a manifest change, or the
  // planning effect's startup timer is reset faster than it can ever fire.
  it('is unchanged when unrelated presence fields churn', () => {
    const before = [{ ...peer('1', [{ hash: hash1, sizeBytes: 100 }]), speaking: false, muted: false }];
    const after = [{ ...peer('1', [{ hash: hash1, sizeBytes: 100 }]), speaking: true, muted: true }];
    expect(advertisedManifestKey(after)).toBe(advertisedManifestKey(before));
  });

  it('changes when a peer advertises a new hash', () => {
    const before = advertisedManifestKey([peer('1', [{ hash: hash1, sizeBytes: 100 }])]);
    const after = advertisedManifestKey([
      peer('1', [{ hash: hash1, sizeBytes: 100 }, { hash: hash2, sizeBytes: 100 }]),
    ]);
    expect(after).not.toBe(before);
  });

  it('changes when a peer retracts a hash (category set Inactive)', () => {
    const before = advertisedManifestKey([peer('1', [{ hash: hash1, sizeBytes: 100 }])]);
    expect(advertisedManifestKey([peer('1', [])])).not.toBe(before);
  });

  it('changes when the same hash moves to a different possessor', () => {
    const a = advertisedManifestKey([peer('1', [{ hash: hash1, sizeBytes: 100 }])]);
    const b = advertisedManifestKey([peer('2', [{ hash: hash1, sizeBytes: 100 }])]);
    expect(b).not.toBe(a);
  });

  it('changes when peers reorder, since possessor selection is order-dependent', () => {
    const p1 = peer('1', [{ hash: hash1, sizeBytes: 100 }]);
    const p2 = peer('2', [{ hash: hash1, sizeBytes: 100 }]);
    expect(advertisedManifestKey([p2, p1])).not.toBe(advertisedManifestKey([p1, p2]));
  });

  it('ignores clip order within one peer (an owner-side drag-reorder changes nothing)', () => {
    const before = advertisedManifestKey([
      peer('1', [{ hash: hash1, sizeBytes: 100 }, { hash: hash2, sizeBytes: 100 }]),
    ]);
    const after = advertisedManifestKey([
      peer('1', [{ hash: hash2, sizeBytes: 100 }, { hash: hash1, sizeBytes: 100 }]),
    ]);
    expect(after).toBe(before);
  });

  it('distinguishes a peer advertising nothing from an empty room', () => {
    expect(advertisedManifestKey([peer('1', [])])).not.toBe(advertisedManifestKey([]));
  });
});
