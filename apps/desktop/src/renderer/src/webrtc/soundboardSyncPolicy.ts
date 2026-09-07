import { MAX_SOUNDBOARD_FETCH_HASHES } from '@chickadee/shared';

/**
 * Pure decisions; useSoundboardSync owns the links and refs. A different domain
 * from fileTransferPolicy.ts, whose chunk/flow-control helpers are nonetheless
 * reused unchanged by useSoundboardSync.
 */

/**
 * Max simultaneous send links a possessor keeps open, across EVERY requester at
 * once — not per fetch-request, which multiplied by the room: peers joining
 * together each send their own request, so a possessor opened this many uploads
 * per newcomer on the one uplink already carrying its voice.
 *
 * A link is now a whole REQUEST rather than one clip, so this bounds connections
 * without bounding clips: three requesters are served at a time, each getting
 * their up-to-32 clips in sequence down one connection.
 */
export const SOUNDBOARD_FETCH_CONCURRENCY = 3;

/**
 * Anti-nonsense bound on the possessor's backlog, in queued REQUESTS. Past it a
 * request is declined outright rather than queued, which the requester settles
 * immediately and retries after a backoff — far better than a place in a queue
 * so long that its 90s watchdog fires first, which is silent and looks broken.
 * Comfortably above the 7 an 8-cap room can produce, so only a peer spamming
 * requests reaches it.
 */
export const MAX_QUEUED_SERVES = 16;

export interface MissingClipPeer {
  id: string;
  /** Stable identity — what the fetch budget is keyed on (see SYNC_BYTE_BUDGET_PER_PEER). */
  userId: string;
  soundboardClips: { hash: string; sizeBytes: number }[];
}

export interface PlannedFetch {
  /** Session id — what the request is addressed to. */
  toPeerId: string;
  /** Stable identity of the same peer — what the caller charges the budget against. */
  toUserId: string;
  clips: { hash: string; sizeBytes: number }[];
}

/**
 * The concurrency gates below throttle the RATE of fetches but not the TOTAL: a
 * manifest is capped at any one instant, yet re-advertising a fresh set costs a
 * peer nothing, so without this one rotating their manifest drives unbounded
 * downloads for as long as they stay in the room.
 *
 * BYTES over a rolling window, not a count per session, because a count bounded
 * the wrong quantity. The old 128-clip ceiling was ~5 category swaps for a user
 * who organizes in banks of 25 and switches between them, after which every peer
 * silently stopped fetching from them until restart — while a peer sharing 128
 * clips of legitimate audio was never the threat. What needs bounding is what a
 * peer can COST, which is bytes; a window then lets an honest heavy user keep
 * working instead of hitting a wall that never lifts.
 *
 * Keyed on the STABLE userId, never the session id: the latter is reminted on
 * every reconnect, letting a peer reset their own budget at will.
 */
export const SYNC_BYTE_BUDGET_PER_PEER = 64 * 1024 * 1024;
export const SYNC_BUDGET_WINDOW_MS = 15 * 60 * 1000;

/** One peer's spend since `windowStart`. */
export interface PeerByteBudget {
  bytes: number;
  windowStart: number;
}

/**
 * A lapsed window reads as empty rather than being pruned, so the ledger needs
 * no sweep of its own and an entry for a peer who left simply stops mattering.
 */
export function canFetchMoreFrom(
  userId: string,
  budget: ReadonlyMap<string, PeerByteBudget>,
  now: number,
  max: number = SYNC_BYTE_BUDGET_PER_PEER,
): boolean {
  const spent = budget.get(userId);
  if (!spent || now - spent.windowStart >= SYNC_BUDGET_WINDOW_MS) return true;
  return spent.bytes < max;
}

/** Charged when a fetch is QUEUED — queuing has already committed to pulling those bytes. */
export function chargeSyncBudget(
  budget: Map<string, PeerByteBudget>,
  userId: string,
  bytes: number,
  now: number,
): void {
  const spent = budget.get(userId);
  if (!spent || now - spent.windowStart >= SYNC_BUDGET_WINDOW_MS) {
    budget.set(userId, { bytes, windowStart: now });
    return;
  }
  spent.bytes += bytes;
}

/**
 * A hash this many failures deep is abandoned for the session. Load-bearing
 * rather than tidy: retrying a dead request at all (which the planner now does)
 * means a possessor that can never serve — an old build, a broken cache — would
 * otherwise be asked again for as long as it stays in the room.
 */
export const MAX_FETCH_ATTEMPTS = 3;

/** Backoff before re-planning after a request dies, so a failing possessor isn't retried in a tight loop. */
export const FETCH_RETRY_DELAY_MS = 15_000;

/** The session state the planner consults; an options object because all four are optional and two are maps. */
export interface FetchPlanContext {
  /** Byte ledger by userId. A peer over budget is skipped ENTIRELY, never capped. */
  budget?: ReadonlyMap<string, PeerByteBudget>;
  /** Failures per hash so far — at MAX_FETCH_ATTEMPTS the hash is abandoned. */
  attempts?: ReadonlyMap<string, number>;
  now?: number;
  maxHashesPerRequest?: number;
}

/**
 * Exactly one possessor per hash — the FIRST peer advertising it — so a hash is
 * never requested from two peers at once.
 *
 * A peer over budget is skipped ENTIRELY rather than capped, so its hashes fall
 * through to the next peer advertising them: an abusive peer can't deny a
 * legitimate one the chance to serve the same clip. The attempt cap is per HASH
 * rather than per (hash, peer) for the opposite reason — it bounds total work on
 * a clip nobody can serve, which is the case it exists for.
 */
export function planMissingClipFetches(
  peers: MissingClipPeer[],
  excludeHashes: ReadonlySet<string>,
  ctx: FetchPlanContext = {},
): PlannedFetch[] {
  const {
    budget = new Map<string, PeerByteBudget>(),
    attempts = new Map<string, number>(),
    now = Date.now(),
    maxHashesPerRequest = MAX_SOUNDBOARD_FETCH_HASHES,
  } = ctx;
  const claimedBy = new Map<string, { toPeerId: string; toUserId: string; sizeBytes: number }>();
  for (const peer of peers) {
    if (!canFetchMoreFrom(peer.userId, budget, now)) continue;
    for (const clip of peer.soundboardClips) {
      if (excludeHashes.has(clip.hash) || claimedBy.has(clip.hash)) continue;
      if ((attempts.get(clip.hash) ?? 0) >= MAX_FETCH_ATTEMPTS) continue;
      claimedBy.set(clip.hash, { toPeerId: peer.id, toUserId: peer.userId, sizeBytes: clip.sizeBytes });
    }
  }

  const byPeer = new Map<string, { toUserId: string; clips: { hash: string; sizeBytes: number }[] }>();
  for (const [hash, { toPeerId, toUserId, sizeBytes }] of claimedBy) {
    const entry = byPeer.get(toPeerId);
    if (entry) entry.clips.push({ hash, sizeBytes });
    else byPeer.set(toPeerId, { toUserId, clips: [{ hash, sizeBytes }] });
  }

  const requests: PlannedFetch[] = [];
  for (const [toPeerId, { toUserId, clips }] of byPeer) {
    for (let i = 0; i < clips.length; i += maxHashesPerRequest) {
      requests.push({ toPeerId, toUserId, clips: clips.slice(i, i + maxHashesPerRequest) });
    }
  }
  return requests;
}

/** Concurrency gate for starting the next send link to a possessor's requester. */
export function canStartFetch(activeCount: number, max: number = SOUNDBOARD_FETCH_CONCURRENCY): boolean {
  return activeCount < max;
}

/**
 * Distinct from SOUNDBOARD_FETCH_CONCURRENCY, which gates one POSSESSOR's own
 * sends. Without this, a join where N peers each have missing clips fires N
 * requests in the same tick, right as the media mesh is stabilizing. Two of
 * these plus three of those is five fresh connections at worst, regardless of
 * room size or of how many clips each request carries.
 */
export const SOUNDBOARD_REQUEST_CONCURRENCY = 2;

/** Concurrency gate for starting the next possessor's fetch-request. */
export function canStartRequest(activeCount: number, max: number = SOUNDBOARD_REQUEST_CONCURRENCY): boolean {
  return activeCount < max;
}

/**
 * Pure planning: the caller tracks which peers are active and removes queued
 * entries once started. Generic over the request shape because only `toPeerId`
 * is read — the chat image pull queues a different payload against the same rule.
 */
export function nextRequestsToStart<T extends { toPeerId: string }>(
  queued: readonly T[],
  activePeerIds: ReadonlySet<string>,
  max: number = SOUNDBOARD_REQUEST_CONCURRENCY,
): T[] {
  const toStart: T[] = [];
  let activeCount = activePeerIds.size;
  for (const request of queued) {
    if (!canStartRequest(activeCount, max)) break;
    if (activePeerIds.has(request.toPeerId) || toStart.some((r) => r.toPeerId === request.toPeerId)) continue;
    toStart.push(request);
    activeCount += 1;
  }
  return toStart;
}

/** Delay before the requester-side effect starts planning/sending fetch-requests after a peers[] change, to let the media mesh's own PCs get past initial signaling first. */
export const SOUNDBOARD_SYNC_STARTUP_DELAY_MS = 1500;

/**
 * Rearmed on every per-clip settlement, so it bounds IDLE time rather than total
 * duration — a request steadily working through 32 clips never trips it.
 *
 * It backstops the one case no message and no link timer can cover: a possessor
 * that never opens a link AT ALL, having left or never received the request.
 * Everything else now settles through the request's own link — each clip as it
 * lands or is skipped, the whole request on any fatal — so `remaining` reaching
 * zero no longer depends on the possessor being well-behaved. Without this a
 * request would still hold one of only two concurrency slots for the session,
 * and two of them would deadlock syncing until restart.
 *
 * Deliberately longer than the link's own worst case, so a request that DID get
 * a link always fails through the link instead.
 */
export const SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS = 90_000;

/**
 * The dependency the planning effect must key on INSTEAD of the `peers` array.
 * `applyPresenceUpdate` rebuilds that array on every presence message and
 * `speaking-state` fires on every VAD edge, so keyed on identity the effect
 * re-runs constantly — and since it arms a timer its own cleanup clears, it
 * would only fire after 1.5s of total silence from everybody. Sync therefore
 * starved in exactly the busy room the feature is for.
 *
 * Peer ORDER is significant (the first advertiser becomes the possessor); clip
 * order WITHIN a peer is not, being just the owner's drag-reorder.
 */
export function advertisedManifestKey(peers: readonly MissingClipPeer[]): string {
  return peers
    .map((peer) => `${peer.id}:${peer.soundboardClips.map((c) => c.hash).sort().join(',')}`)
    .join('|');
}
