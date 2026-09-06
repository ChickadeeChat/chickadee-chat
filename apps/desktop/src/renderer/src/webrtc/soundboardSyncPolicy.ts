import { MAX_SOUNDBOARD_FETCH_HASHES } from '@chickadee/shared';

/**
 * Pure decisions; useSoundboardSync owns the links and refs. A different domain
 * from fileTransferPolicy.ts, whose chunk/flow-control helpers are nonetheless
 * reused unchanged by useSoundboardSync.
 */

/**
 * Max simultaneous per-hash send links a possessor keeps open, across EVERY
 * requester at once — not per fetch-request, which multiplied by the room:
 * peers joining together each send their own request, so a possessor opened
 * this many uploads per newcomer on the one uplink already carrying its voice.
 */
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
 * The concurrency gates below throttle the RATE of fetches but not the TOTAL: a
 * manifest is capped at any one instant, yet re-advertising a fresh set costs a
 * peer nothing, so without this one rotating their manifest drives unbounded
 * downloads for as long as they stay in the room. Deliberately several times the
 * manifest cap, so an honest peer reorganizing mid-session never notices.
 *
 * Keyed on the STABLE userId, never the session id: the latter is reminted on
 * every reconnect, letting a peer reset their own budget at will.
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
 * Exactly one possessor per hash — the FIRST peer advertising it — so a hash is
 * never requested from two peers at once.
 *
 * A peer over its session budget is skipped ENTIRELY rather than capped, so its
 * hashes fall through to the next peer advertising them: an abusive peer can't
 * deny a legitimate one the chance to serve the same clip.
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
 * Distinct from SOUNDBOARD_FETCH_CONCURRENCY, which gates one POSSESSOR's own
 * sends. Without this, a join where N peers each have missing clips fires N
 * requests in the same tick, each opening up to that many fresh
 * RTCPeerConnections (6 x 3 = 18 negotiations from one join, right as the mesh
 * is stabilizing). Caps the worst case at the product, regardless of room size.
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
 * It exists because `remaining` can otherwise never reach zero: every settlement
 * path runs off a per-clip receive link, created lazily on that clip's FIRST
 * inbound signal, so a clip the possessor silently never sends has no link,
 * therefore no CONNECT_TIMEOUT_MS, therefore no callback. That request stays
 * pending forever and holds one of only two concurrency slots for the session;
 * two of them deadlock syncing entirely until restart.
 *
 * Deliberately longer than one clip's own worst case (60s), so a clip that DID
 * get a link always fails through its own timeout. This catches only the ones
 * that never got one.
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
