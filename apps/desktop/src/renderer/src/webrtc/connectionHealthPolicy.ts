// Pure decisions for per-link health; usePeerMesh owns the timer, the
// RTCPeerConnections and the getStats() calls.
//
// PACKETS, not connectionState: an RTCPeerConnection can sit in 'connected' with
// dead RTP (NAT rebind, path death) and the ICE layer never notices. Opus DTX
// means even a MUTED peer emits comfort-noise packets (~2.5/s), so a
// multi-second zero-delta in inbound audio is transport death, never silence.
// The one exception is a link that has never received (peer with no mic sender),
// which `hasReceived` gates.

/** Cadence of the health tick (getStats poll per link). Interval, never rAF:
 * it must keep firing while minimized (backgroundThrottling:false covers it). */
export const HEALTH_TICK_MS = 2_000;
/** Zero packet advance for this long on a once-live link = silent stall. DTX
 * comfort noise is ~2.5 pkts/s, so 3 dead ticks is decisive. */
export const STALL_AFTER_MS = 6_000;
/** A link stuck in new/connecting this long never got its offer/answer through
 * (fire-and-forget relay): relink instead of waiting forever. */
export const MESH_CONNECT_TIMEOUT_MS = 10_000;
/** How long an ICE restart gets to prove itself (packets resuming) before we
 * escalate to a relink. Covers the offer/answer round + connectivity checks. */
export const ICE_RESTART_VERIFY_MS = 8_000;
/** How long a relink (fresh pc, negotiation from scratch) gets to recover. */
export const RELINK_VERIFY_MS = 12_000;
/** Grace on disconnected/failed before relinking: peerLink's own restartIce
 * already fired on entering those states; give it time to work first. */
export const DEGRADED_RELINK_MS = 10_000;
/** Relink attempts before giving up ('failed' pill; a room switch or the next
 * welcome rebuild still recovers the pair). */
export const MAX_RELINK_ATTEMPTS = 3;
/** How long a link↔presence mismatch must persist before reconciliation acts.
 * Far beyond the fan-out-before-presence-update window in useSignaling. */
export const PRESENCE_GRACE_MS = 10_000;

export type HealthPhase = 'ok' | 'restarting' | 'relinking' | 'failed';
export type HealthAction = 'none' | 'restart-ice' | 'relink' | 'give-up';
/** Coarse per-peer signal for the UI (the tile's connection pill). `unreachable`
 * is a give-up on a pair that never connected: no direct path, not a lost one. */
export type HealthUi = 'ok' | 'recovering' | 'failed' | 'unreachable';

export interface LinkHealth {
  phase: HealthPhase;
  /** Deadline (ms) for the current recovery phase to prove itself; 0 when ok. */
  deadline: number;
  relinkAttempts: number;
  /** Last observed cumulative inbound-audio packet count. */
  packets: number;
  /** When `packets` last advanced (seeded to link creation). */
  lastAdvanceAt: number;
  /** True once any inbound audio ever arrived on this link (sticky across
   * relinks so stall recovery keeps demanding real packets, not just ICE). */
  hasReceived: boolean;
  /** True once the pc was ever seen 'connected' (sticky across relinks, like
   * `hasReceived`, which a peer with no audio sender never sets). */
  everConnected: boolean;
  /** First tick the pc was observed disconnected/failed/closed; null while
   * healthy. Times the degraded grace (lastAdvanceAt can't; a never-received
   * link would look "stalled since creation" and relink on the first blip). */
  degradedAt: number | null;
  createdAt: number;
}

export function initialHealth(now: number): LinkHealth {
  return {
    phase: 'ok',
    deadline: 0,
    relinkAttempts: 0,
    packets: 0,
    lastAdvanceAt: now,
    hasReceived: false,
    everConnected: false,
    degradedAt: null,
    createdAt: now,
  };
}

/**
 * The entry for a relinked pair, on either end: the fresh pc's counters restart
 * at zero (against the old baseline, flowing packets would read as a stall), and
 * its build starts the connect clock anew. The ladder itself carries over.
 */
export function rebuiltHealth(h: LinkHealth, now: number): LinkHealth {
  return { ...h, packets: 0, lastAdvanceAt: now, degradedAt: null, createdAt: now };
}

export type RelinkResponse = 'accept' | 'ignore';

/**
 * A peer's relink arriving. Accepted, the pair is rebuilt from this end too, so
 * it gets a fresh deadline and no attempt (the peer's ladder counted it; the old
 * deadline would tear down the pair just handed over). The impolite end builds
 * every relinked pair, so it ignores the polite end's relink while the link it
 * built for its own relink is still connecting (the two crossed and that link
 * already answers it).
 */
export function receiveRelink(
  h: LinkHealth,
  polite: boolean,
  connectionState: RTCPeerConnectionState,
  now: number,
): { next: LinkHealth; action: RelinkResponse } {
  if (!polite && h.phase === 'relinking' && (connectionState === 'new' || connectionState === 'connecting')) {
    return { next: h, action: 'ignore' };
  }
  return {
    next: { ...rebuiltHealth(h, now), phase: 'relinking', deadline: now + RELINK_VERIFY_MS },
    action: 'accept',
  };
}

/** Minimal shape of the RTCStats entries the extractor cares about. */
export interface StatsEntry {
  type?: string;
  kind?: string;
  packetsReceived?: number;
  packetsLost?: number;
}

/**
 * Sum inbound-audio packets from a stats report (pass `[...report.values()]`), received or lost.
 * Voice + screen-share audio are summed deliberately: any inbound RTP proves
 * the transport lives, and transport death is the failure mode we detect.
 */
export function sumInboundAudioPackets(entries: StatsEntry[], field: 'packetsReceived' | 'packetsLost' = 'packetsReceived'): number {
  let total = 0;
  for (const e of entries) {
    if (e.type === 'inbound-rtp' && e.kind === 'audio') total += e[field] ?? 0;
  }
  return total;
}

type StatsReport = { get(id: string): unknown; values(): Iterable<unknown> };
type PairEntry = { type?: string; id?: string; selectedCandidatePairId?: string; nominated?: boolean; state?: string; localCandidateId?: string; remoteCandidateId?: string; candidateType?: string; currentRoundTripTime?: number };

function selectedPair(report: StatsReport): PairEntry | undefined {
  const entries = [...report.values()] as PairEntry[];
  const transport = entries.find((e) => e.type === 'transport' && e.selectedCandidatePairId);
  return transport
    ? (report.get(transport.selectedCandidatePairId!) as PairEntry | undefined)
    : entries.find((e) => e.type === 'candidate-pair' && e.nominated && e.state === 'succeeded');
}

/** The selected candidate pair's round trip in whole ms, or null before one is measured. */
export function selectedPairRttMs(report: StatsReport): number | null {
  const rtt = selectedPair(report)?.currentRoundTripTime;
  return rtt === undefined ? null : Math.round(rtt * 1000);
}

/**
 * The selected candidate pair's types as `<local>/<remote>` (`host/host`,
 * `srflx/prflx`), or null before one is selected. Types only: the stats entries
 * also hold addresses, which a log must never carry.
 */
export function selectedPairTypes(report: StatsReport): string | null {
  const pair = selectedPair(report);
  if (!pair) return null;
  const local = (report.get(pair.localCandidateId ?? '') as PairEntry | undefined)?.candidateType;
  const remote = (report.get(pair.remoteCandidateId ?? '') as PairEntry | undefined)?.candidateType;
  return local && remote ? `${local}/${remote}` : null;
}

/**
 * Run once per link per tick. Returns the next state plus the action to
 * dispatch: 'restart-ice' (in-place, cheapest), 'relink' (rebuild the one link,
 * fresh pc both sides), or 'give-up'.
 *
 * A relink rebuilds the entry (`rebuiltHealth`), baseline and connect clock.
 * Recovery from ANY phase is packets advancing, whatever the state label, or,
 * for a link that has never received, reaching 'connected' at all.
 * `offerStuck` is PeerLink's: our offer went unanswered even when sent again.
 */
export function evaluateHealth(
  h: LinkHealth,
  connectionState: RTCPeerConnectionState,
  packetsNow: number,
  now: number,
  offerStuck = false,
): { next: LinkHealth; action: HealthAction } {
  const advanced = packetsNow > h.packets;
  const degraded =
    connectionState === 'disconnected' ||
    connectionState === 'failed' ||
    connectionState === 'closed';
  const degradedAt = degraded ? (h.degradedAt ?? now) : null;
  const connectedNow = connectionState === 'connected' && !h.everConnected;
  const tracked: LinkHealth =
    advanced || connectedNow || degradedAt !== h.degradedAt
      ? {
          ...h,
          degradedAt,
          ...(advanced ? { packets: packetsNow, lastAdvanceAt: now, hasReceived: true } : {}),
          ...(connectedNow ? { everConnected: true } : {}),
        }
      : h;

  const relink = (): { next: LinkHealth; action: HealthAction } => ({
    next: {
      ...rebuiltHealth(tracked, now),
      phase: 'relinking',
      deadline: now + RELINK_VERIFY_MS,
      relinkAttempts: tracked.relinkAttempts + 1,
    },
    action: 'relink',
  });

  // Before recovery: audio keeps flowing past a stuck offer, which blocks every later negotiation (a camera, a share).
  if (offerStuck && tracked.phase === 'ok') return relink();

  // Recovery exits every phase, including 'failed' (spontaneous recovery).
  // Packet advance alone is proof: connectionState can read 'connecting'
  // mid-ICE-restart while media still flows on the old pair. A link that has
  // never received (no remote mic sender) proves itself by reaching
  // 'connected' at all.
  if (advanced || (connectionState === 'connected' && !tracked.hasReceived)) {
    if (tracked.phase === 'ok' && tracked.relinkAttempts === 0) {
      return { next: tracked, action: 'none' };
    }
    return { next: { ...tracked, phase: 'ok', deadline: 0, relinkAttempts: 0 }, action: 'none' };
  }

  switch (tracked.phase) {
    case 'ok': {
      // Never-established: the offer/answer was lost in the fire-and-forget
      // relay and the pc will wait forever: rebuild the pair.
      if (
        (connectionState === 'new' || connectionState === 'connecting') &&
        !tracked.hasReceived &&
        now - tracked.createdAt >= MESH_CONNECT_TIMEOUT_MS
      ) {
        return relink();
      }
      // Silent stall: 'connected' but packets froze → ICE restart first.
      if (
        connectionState === 'connected' &&
        tracked.hasReceived &&
        now - tracked.lastAdvanceAt >= STALL_AFTER_MS
      ) {
        return {
          next: { ...tracked, phase: 'restarting', deadline: now + ICE_RESTART_VERIFY_MS },
          action: 'restart-ice',
        };
      }
      // Degraded and not healing: peerLink's own restartIce fired on entry to
      // these states; if the pc hasn't recovered after the grace, relink.
      if (degraded && tracked.degradedAt !== null && now - tracked.degradedAt >= DEGRADED_RELINK_MS) {
        return relink();
      }
      return { next: tracked, action: 'none' };
    }
    case 'restarting':
      if (now >= tracked.deadline) return relink();
      return { next: tracked, action: 'none' };
    case 'relinking':
      if (now >= tracked.deadline) {
        if (tracked.relinkAttempts >= MAX_RELINK_ATTEMPTS) {
          return { next: { ...tracked, phase: 'failed', deadline: 0 }, action: 'give-up' };
        }
        return relink();
      }
      return { next: tracked, action: 'none' };
    case 'failed':
      return { next: tracked, action: 'none' };
  }
}

/**
 * A link whose peer vanished (missed peer-left) should close; a peer with no link
 * (lost relink offer) should get one. Mismatches must PERSIST for
 * PRESENCE_GRACE_MS first: mesh listeners see messages before presence state
 * updates, so instantaneous disagreement is normal.
 */
export function reconcileMesh(
  linkIds: string[],
  peerIds: string[],
  pending: Record<string, number>,
  now: number,
): { close: string[]; create: string[]; nextPending: Record<string, number> } {
  const links = new Set(linkIds);
  const peers = new Set(peerIds);
  const close: string[] = [];
  const create: string[] = [];
  const nextPending: Record<string, number> = {};
  for (const id of links) {
    if (peers.has(id)) continue;
    const since = pending[`close:${id}`] ?? now;
    if (now - since >= PRESENCE_GRACE_MS) close.push(id);
    else nextPending[`close:${id}`] = since;
  }
  for (const id of peers) {
    if (links.has(id)) continue;
    const since = pending[`create:${id}`] ?? now;
    if (now - since >= PRESENCE_GRACE_MS) create.push(id);
    else nextPending[`create:${id}`] = since;
  }
  return { close, create, nextPending };
}

/** Collapse the phase to what the tile pill needs. A pair that never connected
 * is still connecting while it relinks, so it shows (and cues) no recovery. */
export function deriveHealthUi({ phase, everConnected }: Pick<LinkHealth, 'phase' | 'everConnected'>): HealthUi {
  if (phase === 'failed') return everConnected ? 'failed' : 'unreachable';
  if (everConnected && (phase === 'restarting' || phase === 'relinking')) return 'recovering';
  return 'ok';
}
