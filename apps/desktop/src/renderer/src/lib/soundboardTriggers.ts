// Pure decision logic for inbound soundboard triggers (the style of
// sfxTriggers.ts) — hooks.useSoundboardPlayback owns the active-voice count
// and the per-peer rate states, and calls into these before playing anything.

/** Hard cap on simultaneous soundboard voices — spam/abuse guard, not a UX choice. */
export const MAX_CONCURRENT_SOUNDBOARD_VOICES = 6;

export interface RatePolicy {
  /** Hard floor between two accepted triggers, whatever the bucket still holds. */
  floorMs: number;
  /** Triggers available back-to-back from rest. */
  burst: number;
  /** Time to regain one token. */
  refillMs: number;
}

/** Tokens held AT `at`; what is available now is derived from the elapsed time. */
export interface RateState {
  tokens: number;
  at: number;
}

/**
 * A flat gap bounds burst rate and nothing else: the 1s one this replaced made
 * 60 clips/minute, forever, fully compliant behaviour. A bucket bounds volume
 * over time instead, and the escalating cooldown falls out of it — drain the
 * burst and the next trigger waits `refillMs` — with no penalty level, no decay
 * timer and nothing remembering the offence.
 */
export const LOCAL_TRIGGER_POLICY: RatePolicy = { floorMs: 400, burst: 4, refillMs: 4_000 };

/**
 * Deliberately MORE lenient than the local policy, and the ordering is
 * load-bearing in both halves. The floor: a sender allowed to fire faster than
 * its listeners accept would play clips audible to itself and to nobody else,
 * so 400 > 250 leaves jitter headroom. The rate: 20/min against the sender's
 * 15/min, so ordinary clock drift can never drop a compliant peer's trigger.
 * Any strictness beyond that buys nothing here — this gate exists for a
 * modified client, which the burst bounds either way.
 */
export const PEER_TRIGGER_POLICY: RatePolicy = { floorMs: 250, burst: 6, refillMs: 3_000 };

/** Concurrency cap: a newest trigger is dropped (not queued) once at the cap. */
export function canPlayTrigger(activeVoices: number, max: number = MAX_CONCURRENT_SOUNDBOARD_VOICES): boolean {
  return activeVoices < max;
}

/**
 * The one rate gate, shared by the local and inbound paths. `ok` is whether
 * this trigger fired; `waitMs` is how long until the NEXT one will be
 * permitted, which holds either way and is what the panel greys its tiles for
 * — so the UI can never claim a cooldown the gate does not enforce, and a
 * press that drains the burst greys for the refill rather than for the floor.
 *
 * A rejected call returns the state untouched: tokens accrue from `at`, which
 * only ever moves on an accepted trigger, so mashing a blocked button neither
 * costs nor delays anything.
 */
export function takeToken(
  state: RateState | undefined,
  now: number,
  policy: RatePolicy,
): { state: RateState; ok: boolean; waitMs: number } {
  // An absent state is one at rest: a full bucket whose floor has just elapsed,
  // so the first trigger takes the same path as every other one.
  const prev = state ?? { tokens: policy.burst, at: now - policy.floorMs };

  const sinceLast = now - prev.at;
  if (sinceLast < policy.floorMs) {
    return { state: prev, ok: false, waitMs: Math.ceil(policy.floorMs - sinceLast) };
  }

  const tokens = Math.min(policy.burst, prev.tokens + sinceLast / policy.refillMs);
  if (tokens < 1) return { state: prev, ok: false, waitMs: Math.ceil((1 - tokens) * policy.refillMs) };

  const next = { tokens: tokens - 1, at: now };
  return { state: next, ok: true, waitMs: Math.max(policy.floorMs, Math.ceil((1 - next.tokens) * policy.refillMs)) };
}

/**
 * Keys are stable `userId`s, so without this the map grows for the lifetime of
 * the app. Behaviour-preserving by construction: an entry this drops is one
 * that has refilled to capacity and cleared its floor, which `takeToken` treats
 * identically to the absent state it becomes.
 */
export function pruneRateStates(
  states: Record<string, RateState>,
  now: number,
  policy: RatePolicy,
): void {
  for (const key of Object.keys(states)) {
    const sinceLast = now - states[key].at;
    if (sinceLast >= policy.floorMs && states[key].tokens + sinceLast / policy.refillMs >= policy.burst) {
      delete states[key];
    }
  }
}

/**
 * How long a trigger naming a clip this device has not synced yet stays
 * eligible to play once the bytes land. Sync is a background pull, so a peer
 * can press a sound before this device holds it — `playClip` then reads an
 * empty cache and the trigger is silent, note and all.
 *
 * Long enough to cover the ordinary case (someone adds a clip and immediately
 * fires it; that syncs in a few seconds), short enough that the sound still
 * reads as belonging to the press rather than arriving out of nowhere. A cold
 * first join can queue far more than this window, and those stay silent by
 * design — a clip landing a minute late is worse than one that never played.
 */
export const PENDING_TRIGGER_TTL_MS = 10_000;

export interface PendingTrigger {
  /** Session id of the presser — the float note's anchor and the mute-gate key. */
  fromPeerId: string;
  at: number;
}

/**
 * Keyed by clip hash, so a repeat press just refreshes the wait. Pruned on
 * write for the same reason `pruneRateStates` is: nothing else ever revisits
 * an entry whose clip never arrives.
 */
export function prunePendingTriggers(
  pending: Map<string, PendingTrigger>,
  now: number,
  ttlMs: number = PENDING_TRIGGER_TTL_MS,
): void {
  for (const [clipId, entry] of pending) {
    if (now - entry.at >= ttlMs) pending.delete(clipId);
  }
}

/**
 * Claim the trigger waiting on `clipId`. Always consumes the entry — an expired
 * one is spent, not retained — so one late press can never play twice.
 */
export function takePendingTrigger(
  pending: Map<string, PendingTrigger>,
  clipId: string,
  now: number,
  ttlMs: number = PENDING_TRIGGER_TTL_MS,
): PendingTrigger | null {
  const entry = pending.get(clipId);
  if (!entry) return null;
  pending.delete(clipId);
  return now - entry.at < ttlMs ? entry : null;
}

/**
 * Local mute gate: usePeerVolumes has no separate mute flag — silence is just
 * volume <= 0 (see its pvMuted convention) — so a peer silenced that way
 * should be inaudible everywhere, including their soundboard triggers, not
 * just their mic.
 */
export function isSenderMuted(fromPeerId: string, volumes: Record<string, number>): boolean {
  return (volumes[fromPeerId] ?? 1) <= 0;
}

/** The slice of a Peer this module needs — the hashes they currently advertise. */
export interface TriggerSourcePeer {
  id: string;
  soundboardClips: { hash: string }[];
}

/**
 * Authorization gate for a CUSTOM inbound trigger: the clip must be one
 * SOMEONE in the room currently advertises — any peer's live manifest, or this
 * device's own active clips. Without a gate, `clipId` is an unchecked key into
 * the local content-addressed cache, so any peer who once learned a hash could
 * make this device play it forever — including clips in a group the owner
 * has since set Inactive (documented as unplayable even by their owner) and
 * clips synced from an unrelated third party. Since a retracted group stops
 * appearing in every manifest, checking against the live manifests is exactly
 * what makes retraction take effect on this path.
 *
 * **It is deliberately NOT bound to the SENDER's own manifest**, which is what
 * it checked originally and which silently broke the feature's main use case.
 * The trigger panel offers every peer's synced clips as tiles
 * (`collectPeerGroups` — that is the entire point of syncing the bytes),
 * so pressing one broadcasts a hash the presser does not own; every other
 * client then dropped it, and because this gate sits ahead of the float-note
 * spawn, the trigger vanished with no sound AND no visual. Only a clip's owner
 * firing their own clip was ever heard room-wide. Owner-binding also buys
 * nothing: a hash advertised by anyone present is already fetchable and
 * playable by everyone present, so the sender's identity adds no authority the
 * room does not collectively grant.
 *
 * `ownHashes` is required because the room roster excludes self (the server
 * snapshots peers BEFORE adding the newcomer), so without it a peer firing
 * THIS user's own clip would be dropped on this machine alone — the same bug,
 * one seat over. Pass the same active-own-clip set that gates serving.
 *
 * Presets never reach here: they're bundled assets with no manifest entry, so
 * the caller only applies this to `source === 'custom'`.
 */
export function isTriggerAdvertised(
  clipId: string,
  peers: readonly TriggerSourcePeer[],
  ownHashes: ReadonlySet<string>,
): boolean {
  return ownHashes.has(clipId) || peers.some((p) => p.soundboardClips.some((c) => c.hash === clipId));
}
