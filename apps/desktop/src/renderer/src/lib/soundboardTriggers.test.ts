import { describe, expect, it } from 'vitest';
import {
  MAX_CONCURRENT_SOUNDBOARD_VOICES,
  MIN_TRIGGER_GAP_MS_PER_PEER,
  PENDING_TRIGGER_TTL_MS,
  canPlayTrigger,
  canTriggerLocally,
  isSenderMuted,
  isTriggerAdvertised,
  prunePendingTriggers,
  pruneTriggerTimes,
  shouldAcceptTrigger,
  takePendingTrigger,
  type PendingTrigger,
} from './soundboardTriggers';
import type { Peer } from '@chickadee/shared';
import { buildSoundboardSections, collectPeerGroups } from './soundboardSections';

describe('canPlayTrigger', () => {
  it('allows play under the default cap', () => {
    expect(canPlayTrigger(0)).toBe(true);
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES - 1)).toBe(true);
  });

  it('blocks at and above the default cap', () => {
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES)).toBe(false);
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES + 1)).toBe(false);
  });

  it('honors a custom cap', () => {
    expect(canPlayTrigger(1, 2)).toBe(true);
    expect(canPlayTrigger(2, 2)).toBe(false);
  });
});

describe('shouldAcceptTrigger', () => {
  it('accepts a peer with no prior trigger', () => {
    expect(shouldAcceptTrigger('peer-a', 1000, {})).toBe(true);
  });

  it('rejects a repeat trigger inside the cooldown window', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-a', 1000 + MIN_TRIGGER_GAP_MS_PER_PEER - 1, lastAt)).toBe(false);
  });

  it('accepts once the cooldown window has fully elapsed', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-a', 1000 + MIN_TRIGGER_GAP_MS_PER_PEER, lastAt)).toBe(true);
  });

  it('tracks peers independently', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-b', 1000, lastAt)).toBe(true);
  });
});

describe('pruneTriggerTimes', () => {
  it('drops entries past the cooldown, which can no longer gate anything', () => {
    const lastAt = { 'peer-a': 1000 };
    pruneTriggerTimes(lastAt, 1000 + MIN_TRIGGER_GAP_MS_PER_PEER);
    expect(lastAt).toEqual({});
  });

  it('keeps entries still inside the cooldown', () => {
    const lastAt = { 'peer-a': 1000 };
    pruneTriggerTimes(lastAt, 1000 + MIN_TRIGGER_GAP_MS_PER_PEER - 1);
    expect(lastAt).toEqual({ 'peer-a': 1000 });
  });

  // The whole point: keys are per-connection session ids, so a peer reconnecting
  // repeatedly must not accumulate one dead entry per blip.
  it('collects a backlog of stale reconnect ids while sparing the live one', () => {
    const lastAt: Record<string, number> = { 'sess-1': 0, 'sess-2': 10, 'sess-3': 20, 'sess-4': 5000 };
    pruneTriggerTimes(lastAt, 5000);
    expect(lastAt).toEqual({ 'sess-4': 5000 });
  });

  it('never drops an entry shouldAcceptTrigger would still reject on', () => {
    const now = 5000;
    const lastAt = { 'peer-a': now - MIN_TRIGGER_GAP_MS_PER_PEER + 1 };
    const blockedBefore = !shouldAcceptTrigger('peer-a', now, lastAt);
    pruneTriggerTimes(lastAt, now);
    expect(blockedBefore).toBe(true);
    expect(shouldAcceptTrigger('peer-a', now, lastAt)).toBe(false);
  });
});

describe('isSenderMuted', () => {
  it('treats an unknown peer as unmuted (default volume 1)', () => {
    expect(isSenderMuted('peer-a', {})).toBe(false);
  });

  it('treats volume 0 as muted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': 0 })).toBe(true);
  });

  it('treats a negative volume as muted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': -1 })).toBe(true);
  });

  it('treats any positive volume as unmuted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': 0.01 })).toBe(false);
    expect(isSenderMuted('peer-a', { 'peer-a': 2 })).toBe(false);
  });

  it('tracks peers independently', () => {
    const volumes = { 'peer-a': 0 };
    expect(isSenderMuted('peer-b', volumes)).toBe(false);
  });
});

describe('isTriggerAdvertised', () => {
  const peers = [
    { id: 'peer-a', soundboardClips: [{ hash: 'hash-1' }, { hash: 'hash-2' }] },
    { id: 'peer-b', soundboardClips: [{ hash: 'hash-3' }] },
  ];
  const noOwn: ReadonlySet<string> = new Set();

  it('accepts a clip a room peer currently advertises', () => {
    expect(isTriggerAdvertised('hash-1', peers, noOwn)).toBe(true);
    expect(isTriggerAdvertised('hash-2', peers, noOwn)).toBe(true);
    expect(isTriggerAdvertised('hash-3', peers, noOwn)).toBe(true);
  });

  it('accepts a clip advertised by someone OTHER than the sender', () => {
    // The cross-peer trigger — the popover's whole purpose. peer-a pressing
    // peer-b's tile broadcasts hash-3, which peer-a does not own; binding this
    // gate to the sender dropped it on every other client, silently and with
    // no float note. Authority comes from the room, not the presser.
    expect(isTriggerAdvertised('hash-3', peers, noOwn)).toBe(true);
  });

  it("accepts this user's OWN clip fired by a peer", () => {
    // The room roster excludes self, so ownHashes is the only thing that can
    // authorize it — without it, the same bug one seat over.
    expect(isTriggerAdvertised('own-hash', peers, new Set(['own-hash']))).toBe(true);
  });

  it('rejects a hash nobody advertises', () => {
    // The retraction case, still enforced: a clip whose owner set its category
    // Inactive, or one synced from a third party who has since left — cached
    // locally, but no longer triggerable by anyone.
    expect(isTriggerAdvertised('retracted-hash', peers, noOwn)).toBe(false);
  });

  it('rejects when every peer advertises nothing', () => {
    expect(isTriggerAdvertised('hash-1', [{ id: 'peer-c', soundboardClips: [] }], noOwn)).toBe(false);
  });

  it('rejects against an empty peer list with no own clips', () => {
    expect(isTriggerAdvertised('hash-1', [], noOwn)).toBe(false);
  });
});

/**
 * The invariant the original sender-bound gate violated: the popover offering a
 * tile as pressable and the receiver's gate accepting the resulting broadcast
 * are two halves of one contract, and they lived in different modules with
 * nothing tying them together. Every enabled custom tile MUST survive the gate
 * on every OTHER client, or pressing it is a silent no-op for the whole room.
 *
 * Room: self owns ownHash, Cara owns peerHash, Dev owns nothing. Self presses
 * both of its tiles; Cara and Dev must both hear both.
 */
describe('popover tiles agree with the inbound gate', () => {
  const ownHash = 'a'.repeat(64);
  const peerHash = 'b'.repeat(64);
  const clip = (hash: string) => ({ hash, name: 'clip', durationMs: 1000, sizeBytes: 1000, category: 'Fun' });
  const asPeer = (id: string, clips: ReturnType<typeof clip>[]) =>
    ({ id, userId: `user-${id}`, displayName: id, accentColor: '', soundboardClips: clips }) as unknown as Peer;

  const cara = asPeer('cara', [clip(peerHash)]);
  const dev = asPeer('dev', []);
  const self = asPeer('self', [clip(ownHash)]);

  // What SELF's panel renders: its own active clips plus Cara's, both synced.
  const pressable = buildSoundboardSections({
    presets: [],
    selfName: 'self',
    selfAccent: '#fff',
    presetsEnabled: false,
    customEnabled: true,
    ownClips: [{ hash: ownHash, name: 'mine', durationMs: 1000, sizeBytes: 1000, categoryId: 'cat-1', shared: true }],
    ownCategories: [{ id: 'cat-1', name: 'Mine' }],
    peerGroups: collectPeerGroups([cara]),
    availableHashes: new Set([ownHash, peerHash]),
  })
    .flatMap((s) => s.tiles)
    .filter((t) => t.source === 'custom' && t.available);

  it('offers self both its own tile and Cara’s tile', () => {
    expect(pressable.map((t) => t.clipId).sort()).toEqual([ownHash, peerHash].sort());
  });

  // Each receiver's roster excludes itself (the server snapshots peers before
  // adding the newcomer), which is why ownHashes has to be part of the gate.
  it.each([
    ['Cara — hears her own clip fired by someone else', [self, dev], new Set([peerHash])],
    ['Dev — owns nothing, hears both from the roster alone', [self, cara], new Set<string>()],
  ])('%s accepts every tile self can press', (_who, roster, ownHashes) => {
    for (const tile of pressable) {
      expect(isTriggerAdvertised(tile.clipId, roster, ownHashes)).toBe(true);
    }
  });

  it('still rejects a hash that has left every manifest', () => {
    // Cara set her category Inactive: her clip vanishes from the roster, and
    // the bytes sitting in self's cache stop being triggerable by anyone.
    const retracted = asPeer('cara', []);
    expect(isTriggerAdvertised(peerHash, [retracted, dev], new Set([ownHash]))).toBe(false);
  });
});

describe('canTriggerLocally', () => {
  it('always allows the very first trigger', () => {
    expect(canTriggerLocally(1_000, null)).toBe(true);
  });

  it('blocks a second trigger inside the gap', () => {
    expect(canTriggerLocally(1_500, 1_000, 1_000)).toBe(false);
  });

  it('allows again exactly at the gap boundary', () => {
    expect(canTriggerLocally(2_000, 1_000, 1_000)).toBe(true);
  });

  // The popover's own cooldown is presentation only; hotkeys and MIDI reach
  // triggerClip without rendering any tile, so this is the real guard.
  it('applies regardless of what set the trigger off', () => {
    expect(canTriggerLocally(1_100, 1_000, 1_000)).toBe(false);
    expect(canTriggerLocally(2_100, 1_000, 1_000)).toBe(true);
  });
});

describe('pending triggers', () => {
  const pendingAt = (at: number): Map<string, PendingTrigger> =>
    new Map([['hash-a', { fromPeerId: 'alice', at }]]);

  it('replays a press whose bytes land inside the TTL', () => {
    const pending = pendingAt(1_000);
    expect(takePendingTrigger(pending, 'hash-a', 1_000 + PENDING_TRIGGER_TTL_MS - 1)).toEqual({
      fromPeerId: 'alice',
      at: 1_000,
    });
  });

  it('drops one that lands at or past the TTL', () => {
    const pending = pendingAt(1_000);
    expect(takePendingTrigger(pending, 'hash-a', 1_000 + PENDING_TRIGGER_TTL_MS)).toBeNull();
  });

  // A clip arriving twice (a re-sync after the cache was cleared) must not
  // resurrect a press that already played.
  it('consumes the entry either way, so one press can only play once', () => {
    const fresh = pendingAt(1_000);
    takePendingTrigger(fresh, 'hash-a', 1_100);
    expect(fresh.size).toBe(0);

    const stale = pendingAt(1_000);
    takePendingTrigger(stale, 'hash-a', 99_000);
    expect(stale.size).toBe(0);
  });

  it('ignores a hash nobody pressed', () => {
    const pending = pendingAt(1_000);
    expect(takePendingTrigger(pending, 'hash-b', 1_100)).toBeNull();
    expect(pending.size).toBe(1);
  });

  // Nothing else revisits an entry whose clip never arrives — the possessor may
  // have left, or never had it — so the write path is the only sweep there is.
  it('prunes only entries past the TTL', () => {
    const pending = new Map<string, PendingTrigger>([
      ['old', { fromPeerId: 'alice', at: 1_000 }],
      ['recent', { fromPeerId: 'bob', at: 50_000 }],
    ]);
    prunePendingTriggers(pending, 50_500);
    expect([...pending.keys()]).toEqual(['recent']);
  });
});
