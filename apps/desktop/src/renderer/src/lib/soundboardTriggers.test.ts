import { describe, expect, it, vi } from 'vitest';
import {
  BOARD_REST,
  CLIP_REPEAT_INBOUND_MS,
  CLIP_REPEAT_LOCAL_MS,
  LOCAL_TRIGGER_POLICY,
  MAX_CONCURRENT_SOUNDBOARD_VOICES,
  PEER_TRIGGER_POLICY,
  PENDING_TRIGGER_TTL_MS,
  STOP_POLICY,
  STOP_REST,
  canPlayTrigger,
  checkClipSlot,
  createTriggerGate,
  isSenderMuted,
  isTriggerAdvertised,
  prunePendingTriggers,
  pruneRateStates,
  stampClipSlot,
  takePendingTrigger,
  takeToken,
  type PendingTrigger,
  type RatePolicy,
  type RateState,
  type TriggerConditions,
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

const POLICY: RatePolicy = { floorMs: 400, burst: 4, refillMs: 4_000 };

/** Fires `count` presses as fast as the floor allows, from rest. */
function drain(count: number, policy: RatePolicy = POLICY): { state: RateState | undefined; last: ReturnType<typeof takeToken> } {
  let state: RateState | undefined;
  let now = 0;
  let last = takeToken(state, now, policy);
  for (let i = 0; i < count; i += 1) {
    last = takeToken(state, now, policy);
    state = last.state;
    now += policy.floorMs;
  }
  return { state, last };
}

describe('takeToken', () => {
  it('fires the first trigger from rest', () => {
    expect(takeToken(undefined, 0, POLICY).ok).toBe(true);
  });

  it('spends one token per accepted trigger', () => {
    expect(drain(1).state?.tokens).toBe(POLICY.burst - 1);
  });

  it('lets the whole burst through back-to-back at the floor', () => {
    let state: RateState | undefined;
    for (let i = 0; i < POLICY.burst; i += 1) {
      const r = takeToken(state, i * POLICY.floorMs, POLICY);
      expect(r.ok).toBe(true);
      state = r.state;
    }
  });

  it('blocks inside the floor even with tokens to spare', () => {
    const first = takeToken(undefined, 0, POLICY);
    const second = takeToken(first.state, POLICY.floorMs - 1, POLICY);
    expect(second.ok).toBe(false);
    expect(second.waitMs).toBe(1);
    expect(first.state.tokens).toBeGreaterThan(1);
  });

  // The whole point of the bucket: a flat gap bounds the burst and nothing
  // else, so sustained spam stayed free forever.
  it('makes the wait jump from the floor to the refill once the burst is drained', () => {
    const { state } = drain(POLICY.burst);
    const blocked = takeToken(state, POLICY.burst * POLICY.floorMs, POLICY);
    expect(blocked.ok).toBe(false);
    expect(blocked.waitMs).toBeGreaterThan(POLICY.floorMs * 4);
  });

  it('reports the next wait on an ACCEPTED trigger too, so a greyout can tell the truth', () => {
    expect(takeToken(undefined, 0, POLICY).waitMs).toBe(POLICY.floorMs);
    // The press that drains the burst is the one that starts costing a refill.
    expect(drain(POLICY.burst).last.waitMs).toBeGreaterThan(POLICY.floorMs);
  });

  it('honours its own reported wait exactly', () => {
    const { state, last } = drain(POLICY.burst);
    const at = (POLICY.burst - 1) * POLICY.floorMs;
    expect(takeToken(state, at + last.waitMs - 1, POLICY).ok).toBe(false);
    expect(takeToken(state, at + last.waitMs, POLICY).ok).toBe(true);
  });

  it('refills gradually rather than all at once', () => {
    const { state } = drain(POLICY.burst);
    const at = (POLICY.burst - 1) * POLICY.floorMs;
    const partial = takeToken(state, at + POLICY.refillMs, POLICY);
    expect(partial.ok).toBe(true);
    expect(partial.state.tokens).toBeLessThan(POLICY.burst - 1);
  });

  it('never refills past the burst, however long the quiet stretch', () => {
    const { state } = drain(POLICY.burst);
    const rested = takeToken(state, 10 * POLICY.burst * POLICY.refillMs, POLICY);
    expect(rested.state.tokens).toBe(POLICY.burst - 1);
  });

  it('leaves the state untouched when it rejects, so mashing costs nothing', () => {
    const first = takeToken(undefined, 0, POLICY);
    const blocked = takeToken(first.state, POLICY.floorMs - 1, POLICY);
    expect(blocked.state).toBe(first.state);
  });

  // Sender-vs-receiver ordering: a trigger this client is allowed to send must
  // never be one its listeners refuse, or it plays for the sender alone.
  it('accepts anything the local policy permits under the peer policy', () => {
    let local: RateState | undefined;
    let peer: RateState | undefined;
    for (let now = 0; now < 120_000; now += LOCAL_TRIGGER_POLICY.floorMs) {
      const sent = takeToken(local, now, LOCAL_TRIGGER_POLICY);
      if (!sent.ok) continue;
      local = sent.state;
      const heard = takeToken(peer, now, PEER_TRIGGER_POLICY);
      expect(heard.ok).toBe(true);
      peer = heard.state;
    }
  });
});

describe('checkClipSlot and stampClipSlot', () => {
  const WINDOW = 5_000;

  it('accepts a clip never stamped and reports its whole window', () => {
    expect(checkClipSlot(new Map(), 'preset:a', 1_000, WINDOW)).toEqual({ ok: true, waitMs: WINDOW });
  });

  it('refuses a repeat inside the window and reports the remainder', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:a', 1_000);
    expect(checkClipSlot(map, 'preset:a', 3_000, WINDOW)).toEqual({ ok: false, waitMs: 3_000 });
  });

  // The same contract takeToken has: a wait it reports is a wait it honours,
  // so a greyout derived from it can never be wrong in either direction.
  it('honours its own reported wait exactly', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:a', 1_000);
    const blocked = checkClipSlot(map, 'preset:a', 2_000, WINDOW);
    expect(checkClipSlot(map, 'preset:a', 2_000 + blocked.waitMs - 1, WINDOW).ok).toBe(false);
    expect(checkClipSlot(map, 'preset:a', 2_000 + blocked.waitMs, WINDOW).ok).toBe(true);
  });

  it('only a stamp starts a rest, so checking never extends one', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:a', 1_000);
    for (let t = 1_100; t < 6_000; t += 100) checkClipSlot(map, 'preset:a', t, WINDOW);
    expect(checkClipSlot(map, 'preset:a', 6_000, WINDOW).ok).toBe(true);
  });

  it('gates per clip, not globally', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:a', 1_000);
    expect(checkClipSlot(map, 'preset:b', 1_000, WINDOW).ok).toBe(true);
  });

  // A preset id and a custom hash share one key space, so the caller keys on
  // clipRef(); these are the two shapes it produces.
  it('keeps a preset and a custom clip apart', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:air-horn', 1_000);
    expect(checkClipSlot(map, 'custom:air-horn', 1_000, WINDOW).ok).toBe(true);
  });

  it('prunes entries past the LONGER window, never one the local path still owes', () => {
    const map = new Map<string, number>();
    stampClipSlot(map, 'preset:old', 0);
    // Inside the local window but past the inbound one: pruning on the shorter
    // window would drop it here and let the local path fire a repeat early.
    stampClipSlot(map, 'preset:trigger', CLIP_REPEAT_INBOUND_MS + 1);
    expect(map.has('preset:old')).toBe(true);

    stampClipSlot(map, 'preset:trigger2', CLIP_REPEAT_LOCAL_MS);
    expect(map.has('preset:old')).toBe(false);
  });

  // The sender/receiver ordering, the same implication the two rate policies
  // are asserted on: anything the local window lets out, every listener's
  // shorter window accepts — so a compliant press is never played to an empty
  // room. Swap the two constants and this fails.
  it('never lets the sender fire a repeat its listeners would drop', () => {
    const sender = new Map<string, number>();
    const listener = new Map<string, number>();
    // The listener stamps a network hop later, which is what eats the slack.
    const LATENCY = CLIP_REPEAT_LOCAL_MS - CLIP_REPEAT_INBOUND_MS;

    for (let now = 0; now <= 120_000; now += 50) {
      if (!checkClipSlot(sender, 'preset:a', now, CLIP_REPEAT_LOCAL_MS).ok) continue;
      stampClipSlot(sender, 'preset:a', now);
      expect(checkClipSlot(listener, 'preset:a', now + LATENCY, CLIP_REPEAT_INBOUND_MS).ok).toBe(true);
      stampClipSlot(listener, 'preset:a', now + LATENCY);
    }
  });
});

describe('pruneRateStates', () => {
  it('drops a bucket back at capacity, which gates nothing a fresh one would not', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: 0 } };
    pruneRateStates(states, POLICY.burst * POLICY.refillMs, POLICY);
    expect(states).toEqual({});
  });

  it('keeps a bucket still holding a debt', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: 0 } };
    pruneRateStates(states, POLICY.refillMs, POLICY);
    expect(states).toEqual({ 'user-a': { tokens: 0, at: 0 } });
  });

  it('keeps a full bucket still inside its floor', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: POLICY.burst, at: 0 } };
    pruneRateStates(states, POLICY.floorMs - 1, POLICY);
    expect(states).toEqual({ 'user-a': { tokens: POLICY.burst, at: 0 } });
  });

  it('collects a backlog of rested peers while sparing the live one', () => {
    const rested = POLICY.burst * POLICY.refillMs;
    const states: Record<string, RateState> = {
      'user-a': { tokens: 0, at: 0 },
      'user-b': { tokens: 1, at: 10 },
      'user-c': { tokens: 0, at: rested },
    };
    pruneRateStates(states, rested, POLICY);
    expect(Object.keys(states)).toEqual(['user-c']);
  });

  it('never drops an entry takeToken would still reject on', () => {
    const now = 5_000;
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: now - POLICY.floorMs } };
    expect(takeToken(states['user-a'], now, POLICY).ok).toBe(false);
    pruneRateStates(states, now, POLICY);
    expect(takeToken(states['user-a'], now, POLICY).ok).toBe(false);
  });
});

describe('isSenderMuted', () => {
  it('treats an unlisted user as unmuted', () => {
    expect(isSenderMuted('user-a', [])).toBe(false);
  });

  it('treats a listed user as muted', () => {
    expect(isSenderMuted('user-a', ['user-a'])).toBe(true);
  });

  it('tracks users independently', () => {
    expect(isSenderMuted('user-b', ['user-a'])).toBe(false);
  });

  // The gate keys on the STABLE userId, never the session id: keyed on the
  // latter a mute would forget itself the next time that peer reconnected,
  // exactly as the per-peer rate bucket would.
  it('does not match a session id that merely looks similar', () => {
    expect(isSenderMuted('peer-a', ['user-a'])).toBe(false);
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
    // The retraction case, still enforced: a clip whose owner set its group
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
  const clip = (hash: string) => ({ hash, name: 'clip', durationMs: 1000, sizeBytes: 1000, group: 'Fun' });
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
    ownClips: [{ hash: ownHash, name: 'mine', durationMs: 1000, sizeBytes: 1000, groupId: 'cat-1', shared: true }],
    ownGroups: [{ id: 'cat-1', name: 'Mine' }],
    peerGroups: collectPeerGroups([cara]),
    availability: () => 'ready',
  })
    .flatMap((s) => s.tiles)
    .filter((t) => t.source === 'custom' && t.availability === 'ready');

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
    // Cara set her group Inactive: her clip vanishes from the roster, and
    // the bytes sitting in self's cache stop being triggerable by anyone.
    const retracted = asPeer('cara', []);
    expect(isTriggerAdvertised(peerHash, [retracted, dev], new Set([ownHash]))).toBe(false);
  });
});

describe('pending triggers', () => {
  const pendingAt = (at: number): Map<string, PendingTrigger> =>
    new Map([['hash-a', { fromPeerId: 'alice', fromUserId: 'user-alice', at }]]);

  it('replays a press whose bytes land inside the TTL', () => {
    const pending = pendingAt(1_000);
    expect(takePendingTrigger(pending, 'hash-a', 1_000 + PENDING_TRIGGER_TTL_MS - 1)).toEqual({
      fromPeerId: 'alice',
      fromUserId: 'user-alice',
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
      ['old', { fromPeerId: 'alice', fromUserId: 'user-alice', at: 1_000 }],
      ['recent', { fromPeerId: 'bob', fromUserId: 'user-bob', at: 50_000 }],
    ]);
    prunePendingTriggers(pending, 50_500);
    expect([...pending.keys()]).toEqual(['recent']);
  });
});

describe('createTriggerGate', () => {
  const T = 1_000_000;
  const conditions = (over: Partial<TriggerConditions> = {}): TriggerConditions => ({
    enabled: true,
    customEnabled: true,
    blocked: false,
    mutedUserIds: [],
    peers: [{ id: 'peer-ada', soundboardClips: [{ hash: 'h1' }] }],
    ownHashes: new Set(),
    voices: 0,
    ...over,
  });
  const open = conditions();

  function mount() {
    const gate = createTriggerGate();
    const rests: [string, number][] = [];
    gate.subscribeRests((key, untilMs) => rests.push([key, untilMs]));
    return { gate, rests };
  }

  /** Holds a press of h1 from Ada, as if its play found no bytes. */
  function heldGate() {
    const mounted = mount();
    mounted.gate.inbound('custom', 'h1', 'user-ada', open, T);
    mounted.gate.hold('h1', 'peer-ada', 'user-ada', T);
    return mounted;
  }

  describe('the order', () => {
    it('refuses every path while the soundboard is off', () => {
      const { gate } = heldGate();
      const off = conditions({ enabled: false });
      expect(gate.local('preset', 'a', off, T)).toBe(false);
      expect(gate.inbound('preset', 'a', 'user-ada', off, T)).toBe(false);
      expect(gate.replay('h1', off, T)).toBeNull();
    });

    it('refuses only our own press while a moderator blocks it', () => {
      const { gate } = mount();
      expect(gate.local('preset', 'a', conditions({ blocked: true }), T)).toBe(false);
      expect(gate.inbound('preset', 'b', 'user-ada', conditions({ blocked: true }), T)).toBe(true);
    });

    it('refuses custom clips on every path while custom clips are off, and never presets', () => {
      const { gate } = mount();
      const noCustom = conditions({ customEnabled: false, ownHashes: new Set(['mine']) });
      expect(gate.local('custom', 'mine', noCustom, T)).toBe(false);
      expect(gate.inbound('custom', 'h1', 'user-ada', noCustom, T)).toBe(false);
      expect(gate.local('preset', 'a', noCustom, T)).toBe(true);
      expect(gate.inbound('preset', 'b', 'user-ada', noCustom, T)).toBe(true);
    });

    it("refuses a peer's custom clip nobody advertises, but not our own press of one", () => {
      const { gate } = mount();
      expect(gate.inbound('custom', 'retracted', 'user-ada', open, T)).toBe(false);
      expect(gate.local('custom', 'retracted', open, T)).toBe(true);
    });

    it('refuses a muted sender without spending their token or the slot', () => {
      const { gate, rests } = mount();
      expect(gate.inbound('preset', 'a', 'user-ada', conditions({ mutedUserIds: ['user-ada'] }), T)).toBe(false);
      expect(rests).toEqual([]);
      expect(gate.inbound('preset', 'a', 'user-ada', open, T)).toBe(true);
    });

    it('refuses every path at the voice cap', () => {
      const { gate } = heldGate();
      const full = conditions({ voices: MAX_CONCURRENT_SOUNDBOARD_VOICES });
      expect(gate.local('preset', 'a', full, T)).toBe(false);
      expect(gate.inbound('preset', 'b', 'user-bo', full, T)).toBe(false);
      expect(gate.replay('h1', full, T)).toBeNull();
    });
  });

  describe('committing', () => {
    it("shares one repeat map between our presses and peers'", () => {
      const { gate } = mount();
      expect(gate.inbound('preset', 'a', 'user-ada', open, T)).toBe(true);
      expect(gate.local('preset', 'a', open, T + 1_000)).toBe(false);
      expect(gate.local('preset', 'b', open, T + 2_000)).toBe(true);
      expect(gate.inbound('preset', 'b', 'user-ada', open, T + 3_000)).toBe(false);
    });

    // Bug 6: the slot used to be stamped before the bucket could refuse.
    it("leaves a clip unrested when the sender's bucket refuses it", () => {
      const { gate } = mount();
      gate.inbound('preset', 'a', 'user-ada', open, T);
      expect(gate.inbound('preset', 'b', 'user-ada', open, T + 100)).toBe(false);
      expect(gate.local('preset', 'b', open, T + 100)).toBe(true);
    });

    it('leaves a clip unrested and the sender a token richer when the voice cap refuses it', () => {
      const { gate } = mount();
      const full = conditions({ voices: MAX_CONCURRENT_SOUNDBOARD_VOICES });
      for (let i = 0; i < 10; i += 1) gate.inbound('preset', `x-${i}`, 'user-ada', full, T);
      expect(gate.local('preset', 'x-0', open, T)).toBe(true);
      for (let i = 0; i < PEER_TRIGGER_POLICY.burst; i += 1) {
        expect(gate.inbound('preset', `a-${i}`, 'user-ada', open, T + i * PEER_TRIGGER_POLICY.floorMs)).toBe(true);
      }
    });

    it('charges the sender no token for a refused repeat', () => {
      const { gate } = mount();
      const step = PEER_TRIGGER_POLICY.floorMs;
      gate.inbound('preset', 'a', 'user-ada', open, T);
      expect(gate.inbound('preset', 'a', 'user-ada', open, T + step)).toBe(false);
      for (let i = 1; i < PEER_TRIGGER_POLICY.burst; i += 1) {
        expect(gate.inbound('preset', `b-${i}`, 'user-ada', open, T + (i + 1) * step)).toBe(true);
      }
    });

    it("keeps each sender's bucket apart", () => {
      const { gate } = mount();
      gate.inbound('preset', 'a', 'user-ada', open, T);
      expect(gate.inbound('preset', 'b', 'user-ada', open, T + 100)).toBe(false);
      expect(gate.inbound('preset', 'c', 'user-bo', open, T + 100)).toBe(true);
    });
  });

  describe('rests', () => {
    it('reports the board and the clip for our accepted press', () => {
      const { gate, rests } = mount();
      gate.local('preset', 'a', open, T);
      expect(rests).toEqual([
        [BOARD_REST, T + LOCAL_TRIGGER_POLICY.floorMs],
        ['preset:a', T + CLIP_REPEAT_LOCAL_MS],
      ]);
    });

    it('reports every rest that refused our press', () => {
      const { gate, rests } = mount();
      gate.local('preset', 'a', open, T);
      gate.local('preset', 'a', open, T + 100);
      expect(rests.slice(2)).toEqual([
        ['preset:a', T + CLIP_REPEAT_LOCAL_MS],
        [BOARD_REST, T + LOCAL_TRIGGER_POLICY.floorMs],
      ]);
    });

    it("rests a clip on our window for a peer's accepted press, and reports nothing for a refused one", () => {
      const { gate, rests } = mount();
      gate.inbound('preset', 'a', 'user-ada', open, T);
      gate.inbound('preset', 'b', 'user-ada', open, T + 100);
      expect(rests).toEqual([['preset:a', T + CLIP_REPEAT_LOCAL_MS]]);
    });

    it('tells a new listener every rest still running, and none that lapsed', () => {
      const { gate } = mount();
      gate.local('preset', 'a', open, T);
      gate.inbound('preset', 'b', 'user-ada', open, T + 100);
      const late: [string, number][] = [];
      gate.subscribeRests((key, untilMs) => late.push([key, untilMs]), T + 500);
      expect(late).toEqual([
        ['preset:a', T + CLIP_REPEAT_LOCAL_MS],
        ['preset:b', T + 100 + CLIP_REPEAT_LOCAL_MS],
        [BOARD_REST, T + LOCAL_TRIGGER_POLICY.floorMs],
      ]);
      const lapsed = vi.fn();
      gate.subscribeRests(lapsed, T + 100 + CLIP_REPEAT_LOCAL_MS);
      expect(lapsed).not.toHaveBeenCalled();
    });

    it('stops reporting to a listener that unsubscribed', () => {
      const gate = createTriggerGate();
      const listener = vi.fn();
      gate.subscribeRests(listener)();
      gate.local('preset', 'a', open, T);
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('replay', () => {
    it("returns the held press, skipping the repeat gate and the bucket its press passed", () => {
      const { gate } = heldGate();
      expect(gate.replay('h1', open, T + 100)).toEqual({ fromPeerId: 'peer-ada', fromUserId: 'user-ada', at: T });
    });

    it('re-runs the mute gate', () => {
      const { gate } = heldGate();
      expect(gate.replay('h1', conditions({ mutedUserIds: ['user-ada'] }), T + 100)).toBeNull();
    });

    it('re-runs retraction', () => {
      const { gate } = heldGate();
      expect(gate.replay('h1', conditions({ peers: [] }), T + 100)).toBeNull();
    });

    it('is spent once, and lapses at the TTL', () => {
      const { gate } = heldGate();
      expect(gate.replay('h1', open, T + 100)).not.toBeNull();
      expect(gate.replay('h1', open, T + 200)).toBeNull();
      gate.hold('h1', 'peer-ada', 'user-ada', T);
      expect(gate.replay('h1', open, T + PENDING_TRIGGER_TTL_MS)).toBeNull();
    });
  });

  describe('stop', () => {
    it('admits a burst, then rests the button until a token refills, without touching the board', () => {
      const { gate, rests } = mount();
      for (let i = 0; i < STOP_POLICY.burst; i += 1) {
        expect(gate.stop(T + i * STOP_POLICY.floorMs)).toBe(true);
      }
      const last = T + STOP_POLICY.burst * STOP_POLICY.floorMs;
      expect(gate.stop(last)).toBe(false);
      expect(rests.every(([key]) => key === STOP_REST)).toBe(true);
      expect(rests.at(-1)![1]).toBeGreaterThan(last);
      expect(gate.local('preset', 'a', open, last)).toBe(true);
    });

    it('drops a held press, so its bytes landing later play nothing', () => {
      const { gate } = heldGate();
      expect(gate.stop(T)).toBe(true);
      expect(gate.replay('h1', open, T)).toBeNull();
    });

    it("drops held presses for a peer's stop too", () => {
      const { gate } = heldGate();
      gate.dropHeld();
      expect(gate.replay('h1', open, T)).toBeNull();
    });

    it('reports a stop rest still running to a late subscriber', () => {
      const gate = createTriggerGate();
      for (let i = 0; i < STOP_POLICY.burst; i += 1) gate.stop(T + i * STOP_POLICY.floorMs);
      const rests: string[] = [];
      gate.subscribeRests((key) => rests.push(key), T + STOP_POLICY.burst * STOP_POLICY.floorMs);
      expect(rests).toContain(STOP_REST);
    });
  });
});
