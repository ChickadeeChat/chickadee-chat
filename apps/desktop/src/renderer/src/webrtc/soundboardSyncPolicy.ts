import { MAX_SOUNDBOARD_FETCH_HASHES } from '@chickadee/shared';

/**
 * Pure decisions for the soundboard clip-fetch orchestration (useSoundboardSync
 * owns the links/refs and calls into these). Distinct from fileTransferPolicy.ts
 * — a different domain — though its chunk/flow-control constants and helpers
 * (CHUNK_BYTES, shouldPauseSend, nextFlowControl, makeBatchFileId, ...) are
 * reused directly, unchanged, by useSoundboardSync.
 */

/** Max simultaneous per-hash send links a possessor keeps open for one fetch-request at a time. */
export const SOUNDBOARD_FETCH_CONCURRENCY = 3;

export interface MissingClipPeer {
  id: string;
  /** Stable identity — what the session fetch budget is keyed on (see MAX_SYNC_FETCHES_PER_PEER). */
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
 * Ceiling on how many DISTINCT clips one peer can cause this device to pull in
 * a single session. The concurrency gates below throttle the RATE of fetches
 * but not the TOTAL: a peer's advertised manifest is capped at
 * MAX_ACTIVE_SOUNDBOARD_CLIPS at any one instant, yet re-advertising a fresh
 * set costs them nothing, so without this a peer rotating their manifest can
 * drive unbounded downloads (and unbounded disk writes) for as long as they
 * stay in the room.
 *
 * Deliberately several times that manifest cap, and raised alongside it, so an
 * honest peer reorganizing their soundboard mid-session never notices it,
 * while an abusive one stops being able to push new bytes. Session-scoped by
 * design — it resets on restart, which is fine: the disk-side
 * MAX_SYNCED_CACHE_BYTES is what bounds the cumulative case.
 *
 * Keyed on the STABLE userId, never the per-connection session id: the latter
 * is reminted on every reconnect, which would let a peer reset their budget at
 * will just by dropping and rejoining.
 */
export const MAX_SYNC_FETCHES_PER_PEER = 128;

/** Whether `userId` still has room in its session fetch budget. */
export function canFetchMoreFrom(
  userId: string,
  fetchedByPeer: ReadonlyMap<string, number>,
  max: number = MAX_SYNC_FETCHES_PER_PEER,
): boolean {
  return (fetchedByPeer.get(userId) ?? 0) < max;
}

/**
 * For each hash advertised by any room peer but not in `excludeHashes`, pick
 * exactly one possessor — the first peer (in `peers` order) advertising it —
 * so a hash is never requested from more than one peer at once in an 8-peer
 * mesh. Returns one batched request per possessor, chunked at
 * `maxHashesPerRequest` (mirrors the MAX_BATCH_FILES-style cap).
 *
 * A peer that has exhausted its session budget (`fetchedByPeer`, see
 * MAX_SYNC_FETCHES_PER_PEER) is skipped entirely rather than merely capped, so
 * its hashes fall through to the next peer advertising them — an abusive peer
 * can't deny a legitimate one the chance to serve the same clip.
 */
export function planMissingClipFetches(
  peers: MissingClipPeer[],
  excludeHashes: ReadonlySet<string>,
  maxHashesPerRequest: number = MAX_SOUNDBOARD_FETCH_HASHES,
  fetchedByPeer: ReadonlyMap<string, number> = new Map(),
): PlannedFetch[] {
  const claimedBy = new Map<string, { toPeerId: string; toUserId: string; sizeBytes: number }>();
  for (const peer of peers) {
    if (!canFetchMoreFrom(peer.userId, fetchedByPeer)) continue;
    for (const clip of peer.soundboardClips) {
      if (excludeHashes.has(clip.hash) || claimedBy.has(clip.hash)) continue;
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
 * Max DIFFERENT possessors the requester pulls from at once — distinct from
 * SOUNDBOARD_FETCH_CONCURRENCY, which gates one possessor's own concurrent
 * sends. Without this gate, a join where N peers each have missing clips
 * fires N simultaneous soundboard-fetch-requests in the same tick, each
 * opening up to SOUNDBOARD_FETCH_CONCURRENCY fresh RTCPeerConnections — e.g.
 * 6 peers x 3 = 18 concurrent connection negotiations from one join event,
 * right as the voice/video mesh is also trying to stabilize. This caps the
 * worst case at SOUNDBOARD_REQUEST_CONCURRENCY x SOUNDBOARD_FETCH_CONCURRENCY
 * regardless of room size.
 */
export const SOUNDBOARD_REQUEST_CONCURRENCY = 2;

/** Concurrency gate for starting the next possessor's fetch-request. */
export function canStartRequest(activeCount: number, max: number = SOUNDBOARD_REQUEST_CONCURRENCY): boolean {
  return activeCount < max;
}

/**
 * From a queue of planned per-possessor fetch-requests, pick the next ones
 * to actually send — skipping possessors already active — up to `max` total
 * concurrently-active possessors. Pure planning only: the caller is
 * responsible for tracking which peers are "active" and removing queued
 * entries once started.
 */
export function nextRequestsToStart(
  queued: readonly PlannedFetch[],
  activePeerIds: ReadonlySet<string>,
  max: number = SOUNDBOARD_REQUEST_CONCURRENCY,
): PlannedFetch[] {
  const toStart: PlannedFetch[] = [];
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
 * How long a requester waits without ANY clip in a fetch-request settling
 * before abandoning the whole request. Rearmed on every per-clip settlement,
 * so it bounds idle time rather than total duration — a request steadily
 * working through 32 clips never trips it.
 *
 * It exists because a requester's `remaining` counter can otherwise never
 * reach zero. Every settlement path runs off a per-clip receive link, and
 * those are created lazily on the FIRST inbound signal for that clip — so a
 * clip the possessor silently never sends (retracted between advertising and
 * serving, evicted from its cache in that window, or the possessor simply
 * leaving) has no link, therefore no CONNECT_TIMEOUT_MS to fire, therefore no
 * callback. The request stays pending forever and its possessor keeps one of
 * only SOUNDBOARD_REQUEST_CONCURRENCY slots for the rest of the session; two
 * of those deadlock soundboard syncing entirely until the app restarts.
 *
 * 90s is deliberately longer than one clip's own worst case
 * (CONNECT_TIMEOUT_MS + FINISH_TIMEOUT_MS = 60s in fileTransferPolicy), so a
 * clip that DID get a link always fails through its own timeout and settles
 * normally. This only ever catches the clips that never got one.
 */
export const SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS = 90_000;

/**
 * A VALUE signature of what every peer currently advertises — the dependency
 * the planning effect must key on instead of the `peers` array itself.
 *
 * `applyPresenceUpdate` rebuilds `peers` on EVERY presence message, and
 * `speaking-state` fires on every VAD edge for every peer in the room. Keyed
 * on array identity, the planning effect re-runs that often, and since it arms
 * a SOUNDBOARD_SYNC_STARTUP_DELAY_MS timer whose cleanup clears the pending
 * one, it would only ever actually fire after a continuous 1.5s window with
 * zero presence traffic from anybody. In a quiet room that's immediate; in an
 * actual conversation — precisely when someone activates a category — sync
 * starves, and peer clips sit dim at "syncing..." until the room goes quiet.
 *
 * Peer ORDER is deliberately significant (planMissingClipFetches picks the
 * first peer advertising a hash as its possessor, so a reordered roster is a
 * genuinely different plan), while clip order WITHIN a peer is not — that's
 * just the owner's drag-reorder in the sounds manager, which changes nothing
 * about who has what.
 */
export function advertisedManifestKey(peers: readonly MissingClipPeer[]): string {
  return peers
    .map((peer) => `${peer.id}:${peer.soundboardClips.map((c) => c.hash).sort().join(',')}`)
    .join('|');
}
