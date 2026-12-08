import { describe, expect, it } from 'vitest';
import {
  DEGRADED_RELINK_MS,
  HEALTH_TICK_MS,
  ICE_RESTART_VERIFY_MS,
  MAX_RELINK_ATTEMPTS,
  MESH_CONNECT_TIMEOUT_MS,
  PRESENCE_GRACE_MS,
  RELINK_VERIFY_MS,
  STALL_AFTER_MS,
  deriveHealthUi,
  evaluateHealth,
  initialHealth,
  rebuiltHealth,
  receiveRelink,
  reconcileMesh,
  selectedPairRttMs,
  selectedPairTypes,
  sumInboundAudioPackets,
  type HealthPhase,
  type LinkHealth,
} from './connectionHealthPolicy';

const T0 = 1_000_000;

/** A healthy, receiving link at T0: packets seen, phase ok. */
function liveHealth(): LinkHealth {
  return { ...initialHealth(T0), packets: 500, lastAdvanceAt: T0, hasReceived: true, everConnected: true };
}

describe('sumInboundAudioPackets', () => {
  it('sums only inbound-rtp audio entries', () => {
    expect(
      sumInboundAudioPackets([
        { type: 'inbound-rtp', kind: 'audio', packetsReceived: 100 },
        { type: 'inbound-rtp', kind: 'audio', packetsReceived: 40 }, // screen audio
        { type: 'inbound-rtp', kind: 'video', packetsReceived: 9000 },
        { type: 'outbound-rtp', kind: 'audio', packetsReceived: 7 },
        { type: 'candidate-pair' },
      ]),
    ).toBe(140);
  });

  it('returns 0 for an empty or irrelevant report', () => {
    expect(sumInboundAudioPackets([])).toBe(0);
    expect(sumInboundAudioPackets([{ type: 'transport' }])).toBe(0);
  });

  it('sums the lost packets of the same entries when asked', () => {
    const entries = [
      { type: 'inbound-rtp', kind: 'audio', packetsReceived: 100, packetsLost: 3 },
      { type: 'inbound-rtp', kind: 'audio', packetsReceived: 40 },
      { type: 'inbound-rtp', kind: 'video', packetsLost: 50 },
    ];
    expect(sumInboundAudioPackets(entries, 'packetsLost')).toBe(3);
  });
});

describe('selectedPairTypes', () => {
  const candidates = [
    ['l', { type: 'local-candidate', candidateType: 'srflx' }],
    ['r', { type: 'remote-candidate', candidateType: 'prflx' }],
  ] as const;

  it('reads the pair the transport selected', () => {
    const report = new Map<string, unknown>([
      ...candidates,
      ['p', { type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }],
      ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
    ]);
    expect(selectedPairTypes(report)).toBe('srflx/prflx');
  });

  it('falls back to a nominated succeeded pair', () => {
    const report = new Map<string, unknown>([
      ...candidates,
      ['x', { type: 'candidate-pair', nominated: false, state: 'succeeded', localCandidateId: 'r', remoteCandidateId: 'r' }],
      ['p', { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'l', remoteCandidateId: 'r' }],
    ]);
    expect(selectedPairTypes(report)).toBe('srflx/prflx');
  });

  it('is null with no selected pair', () => {
    expect(selectedPairTypes(new Map<string, unknown>(candidates))).toBeNull();
  });

  it("reads the selected pair's round trip in whole ms, or null before one is measured", () => {
    const report = (pair: object) => new Map<string, unknown>([['p', { type: 'candidate-pair', ...pair }], ['t', { type: 'transport', selectedCandidatePairId: 'p' }]]);
    expect(selectedPairRttMs(report({ currentRoundTripTime: 0.0426 }))).toBe(43);
    expect(selectedPairRttMs(report({}))).toBeNull();
    expect(selectedPairRttMs(new Map())).toBeNull();
  });
});

describe('evaluateHealth: packet tracking & recovery', () => {
  it('advancing packets while connected stays ok and refreshes lastAdvanceAt', () => {
    const t = T0 + 2000;
    const { next, action } = evaluateHealth(liveHealth(), 'connected', 600, t);
    expect(action).toBe('none');
    expect(next.phase).toBe('ok');
    expect(next.packets).toBe(600);
    expect(next.lastAdvanceAt).toBe(t);
  });

  it('first packets flip hasReceived', () => {
    const { next } = evaluateHealth(initialHealth(T0), 'connected', 3, T0 + 2000);
    expect(next.hasReceived).toBe(true);
  });

  it('a never-received link that is connected is healthy (listen-only peer)', () => {
    const old = { ...initialHealth(T0) };
    const { next, action } = evaluateHealth(old, 'connected', 0, T0 + 60_000);
    expect(action).toBe('none');
    expect(next.phase).toBe('ok');
  });

  it('packet advance alone recovers any phase, even mid-restart with a stale state label', () => {
    const h: LinkHealth = {
      ...liveHealth(),
      phase: 'restarting',
      deadline: T0 + 1000, // already past
      relinkAttempts: 2,
    };
    const { next, action } = evaluateHealth(h, 'connecting', 700, T0 + 2000);
    expect(action).toBe('none');
    expect(next.phase).toBe('ok');
    expect(next.relinkAttempts).toBe(0);
  });

  it('recovery exits failed (spontaneous recovery)', () => {
    const h: LinkHealth = { ...liveHealth(), phase: 'failed', relinkAttempts: 3 };
    const { next } = evaluateHealth(h, 'connected', 501, T0 + 2000);
    expect(next.phase).toBe('ok');
    expect(next.relinkAttempts).toBe(0);
  });
});

describe('evaluateHealth: connect timeout (lost offer/answer)', () => {
  it('relinks a link stuck in connecting past the timeout', () => {
    const t = T0 + MESH_CONNECT_TIMEOUT_MS;
    const { next, action } = evaluateHealth(initialHealth(T0), 'connecting', 0, t);
    expect(action).toBe('relink');
    expect(next.phase).toBe('relinking');
    expect(next.relinkAttempts).toBe(1);
    expect(next.deadline).toBe(t + RELINK_VERIFY_MS);
  });

  it('waits below the timeout', () => {
    const { action } = evaluateHealth(
      initialHealth(T0),
      'new',
      0,
      T0 + MESH_CONNECT_TIMEOUT_MS - 1,
    );
    expect(action).toBe('none');
  });

  it('never fires for a link that has received (mid-call state regressions)', () => {
    const h = { ...liveHealth(), createdAt: T0 - 60_000 };
    const { action } = evaluateHealth(h, 'connecting', 500, T0 + STALL_AFTER_MS - 1);
    expect(action).toBe('none');
  });

  // The next timeout measures the rebuilt pair's own build, on both ends.
  it('restarts the connect clock at a relink', () => {
    const t = T0 + MESH_CONNECT_TIMEOUT_MS;
    const { next } = evaluateHealth(initialHealth(T0), 'connecting', 0, t);
    expect(next.createdAt).toBe(t);
  });
});

describe('evaluateHealth: a stuck offer', () => {
  it('relinks a live link whose offer went unanswered even when sent again, though its audio still flows', () => {
    const { next, action } = evaluateHealth(liveHealth(), 'connected', 600, T0 + 2000, true);
    expect(action).toBe('relink');
    expect(next).toMatchObject({ phase: 'relinking', relinkAttempts: 1, deadline: T0 + 2000 + RELINK_VERIFY_MS });
  });

  it('leaves a link already recovering or given up to its own ladder', () => {
    for (const phase of ['restarting', 'relinking', 'failed'] as const) {
      const h: LinkHealth = { ...liveHealth(), phase, deadline: T0 + 60_000 };
      expect(evaluateHealth(h, 'connected', 500, T0 + 2000, true).action).toBe('none');
    }
  });
});

describe('rebuiltHealth', () => {
  it('resets the packet baseline and the connect clock, and keeps the ladder', () => {
    const h: LinkHealth = {
      ...liveHealth(),
      phase: 'restarting',
      deadline: T0 + 5_000,
      relinkAttempts: 2,
      degradedAt: T0 - 1_000,
      createdAt: T0 - 60_000,
    };
    expect(rebuiltHealth(h, T0 + 1_000)).toEqual({
      ...h,
      packets: 0,
      lastAdvanceAt: T0 + 1_000,
      degradedAt: null,
      createdAt: T0 + 1_000,
    });
  });
});

describe('receiveRelink', () => {
  const relinking = (): LinkHealth => ({ ...liveHealth(), phase: 'relinking', deadline: T0 + 5_000, relinkAttempts: 1 });

  it('rebuilds the entry with a fresh deadline and spends no attempt', () => {
    const h: LinkHealth = { ...liveHealth(), phase: 'restarting', deadline: T0 + 5_000, relinkAttempts: 1, degradedAt: T0 - 1_000 };
    const { next, action } = receiveRelink(h, true, 'connected', T0 + 1_000);
    expect(action).toBe('accept');
    expect(next).toEqual({
      ...rebuiltHealth(h, T0 + 1_000),
      phase: 'relinking',
      deadline: T0 + 1_000 + RELINK_VERIFY_MS,
      relinkAttempts: 1,
    });
  });

  it.each<HealthPhase>(['ok', 'restarting', 'relinking', 'failed'])('shows a receiver in %s as recovering', (phase) => {
    const { next } = receiveRelink({ ...liveHealth(), phase }, true, 'connected', T0);
    expect(deriveHealthUi(next)).toBe('recovering');
  });

  it.each<RTCPeerConnectionState>(['new', 'connecting'])(
    'as the impolite end, ignores a request while the link it built for a relink is %s',
    (state) => {
      const h = relinking();
      expect(receiveRelink(h, false, state, T0 + 1_000)).toEqual({ next: h, action: 'ignore' });
    },
  );

  it('as the impolite end, honours a request once its link connected, or outside a relink of its own', () => {
    expect(receiveRelink(relinking(), false, 'connected', T0).action).toBe('accept');
    expect(receiveRelink({ ...liveHealth(), phase: 'restarting' }, false, 'connecting', T0).action).toBe('accept');
    expect(receiveRelink(initialHealth(T0), false, 'new', T0).action).toBe('accept');
    expect(receiveRelink({ ...relinking(), phase: 'failed' }, false, 'new', T0).action).toBe('accept');
  });

  it('as the polite end, accepts every relink', () => {
    expect(receiveRelink(relinking(), true, 'connecting', T0).action).toBe('accept');
  });

  it('gives up again at the deadline, without a relink, after accepting one it had given up on', () => {
    const failed: LinkHealth = { ...liveHealth(), phase: 'failed', relinkAttempts: MAX_RELINK_ATTEMPTS };
    const { next } = receiveRelink(failed, false, 'new', T0);
    const { next: after, action } = evaluateHealth(next, 'connecting', 0, next.deadline);
    expect(action).toBe('give-up');
    expect(after.phase).toBe('failed');
  });
});

describe('a relink between two simulated ends', () => {
  // A small model of the pair, enough to tell a rebuilt pair from a stranded one:
  // a built link offers, an end with no link answers an offer with a new one, an
  // impolite link with its own offer out ignores a colliding offer and a polite
  // one takes it, and two links connect only as each other's counterpart, SETUP
  // after the later of them learned of the other. The first pair's packets stop
  // at STALL; any pair that connects carries them.
  const STALL = 20_000;
  const SETUP = 1_500;
  const END = 120_000;
  const LATENCY = 80;

  interface Link {
    id: number;
    partner: number | null;
    pairedAt: number;
    built: boolean;
  }
  interface End {
    polite: boolean;
    stalls: boolean;
    link: Link | null;
    packets: number;
    health: LinkHealth;
    builds: number;
    everFailed: boolean;
  }
  type Msg = { kind: 'relink' } | { kind: 'offer'; from: number } | { kind: 'answer'; from: number; to: number };

  function simulate(offsets: { impolite: number; polite: number }, stalls: ('impolite' | 'polite')[], stalled: RTCPeerConnectionState) {
    const end = (polite: boolean, id: number, partner: number): End => ({
      polite,
      stalls: stalls.includes(polite ? 'polite' : 'impolite'),
      link: { id, partner, pairedAt: 0, built: false },
      packets: 0,
      health: initialHealth(0),
      builds: 0,
      everFailed: false,
    });
    const impolite = end(false, 1, 2);
    const polite = end(true, 2, 1);
    const other = (e: End): End => (e === impolite ? polite : impolite);
    let now = 0;
    let nextId = 3;
    let seq = 0;
    const queue: { at: number; seq: number; run: () => void }[] = [];
    const at = (time: number, run: () => void): void => void queue.push({ at: time, seq: seq++, run });
    const send = (to: End, msg: Msg): void => at(now + LATENCY, () => receive(to, msg));

    const onFirstPair = (e: End): boolean => e.link !== null && e.link.id <= 2;
    const connected = (e: End): boolean => {
      const theirs = other(e).link;
      return (
        e.link !== null &&
        theirs !== null &&
        e.link.partner === theirs.id &&
        theirs.partner === e.link.id &&
        now >= Math.max(e.link.pairedAt, theirs.pairedAt) + SETUP
      );
    };
    const state = (e: End): RTCPeerConnectionState => {
      if (!e.link) return 'new';
      if (onFirstPair(e)) return now >= STALL && e.stalls ? stalled : 'connected';
      return connected(e) ? 'connected' : 'connecting';
    };
    const flowing = (e: End): boolean =>
      onFirstPair(e) ? onFirstPair(other(e)) && !(now >= STALL && e.stalls) : connected(e);

    const newLink = (e: End, partner: number | null): Link => {
      e.link = { id: nextId++, partner, pairedAt: now, built: partner === null };
      e.packets = 0;
      return e.link;
    };
    // The mesh's rebuild step: drop our half, tell the peer if we started it, and build only as the impolite end.
    const rebuild = (e: End, tell: boolean): void => {
      e.link = null;
      if (tell) send(other(e), { kind: 'relink' });
      if (e.polite) return;
      e.builds += 1;
      send(other(e), { kind: 'offer', from: newLink(e, null).id });
    };
    const receive = (e: End, msg: Msg): void => {
      if (msg.kind === 'relink') {
        const { next, action } = receiveRelink(e.health, e.polite, state(e), now);
        e.health = next;
        if (action === 'accept') rebuild(e, false);
      } else if (msg.kind === 'offer') {
        if (!e.link) send(other(e), { kind: 'answer', from: newLink(e, msg.from).id, to: msg.from });
        else if (e.link.built && e.link.partner === null && e.polite) {
          e.link.partner = msg.from;
          e.link.pairedAt = now;
          send(other(e), { kind: 'answer', from: e.link.id, to: msg.from });
        }
      } else if (e.link?.id === msg.to && e.link.partner === null) {
        e.link.partner = msg.from;
        e.link.pairedAt = now;
      }
    };
    const tick = (e: End): void => {
      at(now + HEALTH_TICK_MS, () => tick(e));
      if (!e.link) return; // the mesh polls links only
      if (flowing(e)) e.packets += 25;
      const { next, action } = evaluateHealth(e.health, state(e), e.packets, now);
      e.health = next;
      if (next.phase === 'failed') e.everFailed = true;
      if (action === 'relink') rebuild(e, true);
    };

    at(offsets.impolite + HEALTH_TICK_MS, () => tick(impolite));
    at(offsets.polite + HEALTH_TICK_MS, () => tick(polite));
    for (;;) {
      queue.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const event = queue.shift()!;
      if (event.at > END) break;
      now = event.at;
      event.run();
    }
    return { impolite, polite, connected: connected(impolite) };
  }

  const expectOneRebuild = ({ impolite, polite, connected }: ReturnType<typeof simulate>): void => {
    expect(connected).toBe(true);
    expect([impolite.everFailed, polite.everFailed]).toEqual([false, false]);
    expect([impolite.health.phase, polite.health.phase]).toEqual(['ok', 'ok']);
    expect([impolite.builds, polite.builds]).toEqual([1, 0]);
  };

  // Offsets below LATENCY make the two ends' relinks cross on the wire.
  const OFFSETS = [
    { impolite: 0, polite: 0 },
    ...[40, LATENCY, 120, 1_000, 1_990].flatMap((d) => [
      { impolite: 0, polite: d },
      { impolite: d, polite: 0 },
    ]),
  ];

  it.each(OFFSETS)('rebuilds a two-way stall once, ticks at %o', (offsets) => {
    expectOneRebuild(simulate(offsets, ['impolite', 'polite'], 'connected'));
  });

  it.each(OFFSETS)('rebuilds a pair both ends see disconnected once, ticks at %o', (offsets) => {
    expectOneRebuild(simulate(offsets, ['impolite', 'polite'], 'disconnected'));
  });

  it.each(['impolite', 'polite'] as const)('rebuilds a stall only the %s end sees once', (side) => {
    expectOneRebuild(simulate({ impolite: 0, polite: 1_000 }, [side], 'connected'));
  });
});

describe('evaluateHealth: silent stall escalation', () => {
  it('frozen packets while connected trigger restart-ice after the stall window', () => {
    const t = T0 + STALL_AFTER_MS;
    const { next, action } = evaluateHealth(liveHealth(), 'connected', 500, t);
    expect(action).toBe('restart-ice');
    expect(next.phase).toBe('restarting');
    expect(next.deadline).toBe(t + ICE_RESTART_VERIFY_MS);
  });

  it('does not fire below the stall window', () => {
    const { action } = evaluateHealth(liveHealth(), 'connected', 500, T0 + STALL_AFTER_MS - 1);
    expect(action).toBe('none');
  });

  it('never fires for a link that has never received', () => {
    const { action } = evaluateHealth(initialHealth(T0), 'connected', 0, T0 + STALL_AFTER_MS * 5);
    expect(action).toBe('none');
  });

  it('an unverified restart escalates to relink at its deadline', () => {
    const stalled = evaluateHealth(liveHealth(), 'connected', 500, T0 + STALL_AFTER_MS).next;
    const { next, action } = evaluateHealth(stalled, 'connected', 500, stalled.deadline);
    expect(action).toBe('relink');
    expect(next.phase).toBe('relinking');
    expect(next.packets).toBe(0); // fresh pc counters restart at zero
  });

  it('a relink recovers when packets resume on the fresh pc (counter reset handled)', () => {
    const relinking: LinkHealth = {
      ...liveHealth(),
      phase: 'relinking',
      deadline: T0 + RELINK_VERIFY_MS,
      relinkAttempts: 1,
      packets: 0,
      lastAdvanceAt: T0,
    };
    const { next, action } = evaluateHealth(relinking, 'connected', 42, T0 + 4000);
    expect(action).toBe('none');
    expect(next.phase).toBe('ok');
    expect(next.relinkAttempts).toBe(0);
  });

  it('gives up after MAX_RELINK_ATTEMPTS', () => {
    let h: LinkHealth = {
      ...liveHealth(),
      phase: 'relinking',
      deadline: T0,
      relinkAttempts: 1,
      packets: 0,
    };
    let t = T0;
    let lastAction = '';
    for (let i = 0; i < MAX_RELINK_ATTEMPTS; i++) {
      t = h.deadline;
      const r = evaluateHealth(h, 'connecting', 0, t);
      h = r.next;
      lastAction = r.action;
    }
    expect(lastAction).toBe('give-up');
    expect(h.phase).toBe('failed');
    // Failed is quiescent: no further actions.
    expect(evaluateHealth(h, 'failed', 0, t + 60_000).action).toBe('none');
  });
});

describe('evaluateHealth: degraded states', () => {
  it('relinks after the grace once the pc reports disconnected', () => {
    const h = liveHealth();
    const first = evaluateHealth(h, 'disconnected', 500, T0 + 1000).next;
    expect(first.degradedAt).toBe(T0 + 1000);
    const { action } = evaluateHealth(first, 'disconnected', 500, T0 + 1000 + DEGRADED_RELINK_MS);
    expect(action).toBe('relink');
  });

  it('does not instantly relink an old never-received link on its first blip', () => {
    const h = { ...initialHealth(T0), createdAt: T0 - 120_000, lastAdvanceAt: T0 - 120_000 };
    const { action } = evaluateHealth(h, 'disconnected', 0, T0);
    expect(action).toBe('none');
  });

  it('clears degradedAt when the pc heals before the grace', () => {
    const first = evaluateHealth(liveHealth(), 'disconnected', 500, T0 + 1000).next;
    const healed = evaluateHealth(first, 'connected', 510, T0 + 3000).next;
    expect(healed.degradedAt).toBeNull();
  });
});

describe('reconcileMesh', () => {
  it('holds mismatches during the grace, then acts', () => {
    const first = reconcileMesh(['a', 'b'], ['a'], {}, T0);
    expect(first.close).toEqual([]);
    expect(first.nextPending['close:b']).toBe(T0);
    const later = reconcileMesh(['a', 'b'], ['a'], first.nextPending, T0 + PRESENCE_GRACE_MS);
    expect(later.close).toEqual(['b']);
    expect(later.nextPending['close:b']).toBeUndefined();
  });

  it('creates links for peers that stayed linkless past the grace', () => {
    const first = reconcileMesh(['a'], ['a', 'c'], {}, T0);
    expect(first.create).toEqual([]);
    const later = reconcileMesh(['a'], ['a', 'c'], first.nextPending, T0 + PRESENCE_GRACE_MS);
    expect(later.create).toEqual(['c']);
  });

  it('drops a pending entry once the mismatch resolves itself', () => {
    const first = reconcileMesh(['a', 'b'], ['a'], {}, T0);
    const resolved = reconcileMesh(['a', 'b'], ['a', 'b'], first.nextPending, T0 + 1000);
    expect(resolved.close).toEqual([]);
    expect(resolved.nextPending).toEqual({});
  });

  it('a matched mesh yields no work', () => {
    const r = reconcileMesh(['a', 'b'], ['b', 'a'], {}, T0);
    expect(r).toEqual({ close: [], create: [], nextPending: {} });
  });
});

describe('deriveHealthUi', () => {
  it('maps phases to the tile pill signal for a pair that has connected', () => {
    expect(deriveHealthUi({ phase: 'ok', everConnected: true })).toBe('ok');
    expect(deriveHealthUi({ phase: 'restarting', everConnected: true })).toBe('recovering');
    expect(deriveHealthUi({ phase: 'relinking', everConnected: true })).toBe('recovering');
    expect(deriveHealthUi({ phase: 'failed', everConnected: true })).toBe('failed');
  });

  it('keeps a pair that never connected out of recovery, and gives it up as unreachable', () => {
    expect(deriveHealthUi({ phase: 'relinking', everConnected: false })).toBe('ok');
    expect(deriveHealthUi({ phase: 'failed', everConnected: false })).toBe('unreachable');
  });
});

describe('evaluateHealth: a pair that never connects', () => {
  it('reaching connected once is remembered across relinks', () => {
    const { next } = evaluateHealth(initialHealth(T0), 'connected', 0, T0 + HEALTH_TICK_MS);
    expect(next.everConnected).toBe(true);
    expect(rebuiltHealth(next, T0 + 10_000).everConnected).toBe(true);
  });

  it('ends unreachable once every relink has timed out without a connection', () => {
    let h = initialHealth(T0);
    let t = T0;
    for (let i = 0; i < 100 && h.phase !== 'failed'; i++) {
      t += HEALTH_TICK_MS;
      h = evaluateHealth(h, 'connecting', 0, t).next;
    }
    expect(h.phase).toBe('failed');
    expect(deriveHealthUi(h)).toBe('unreachable');
  });
});
