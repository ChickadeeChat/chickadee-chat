import { MAX_CHAT_IMAGE_FETCH_HASHES, type ChatImageMime } from '@chickadee/shared';

/** Pure decisions and numbers for the chat image pull; the pull module (webrtc/pull.ts) runs it. */

/**
 * One sender's simultaneous send links, across EVERY requester at once — not per
 * fetch-request, which multiplied by the room: a posted image reaches all peers
 * in the same instant, so their debounces expire together and the poster opened
 * a link per peer. Half the soundboard's, because an image is up to 8x a clip.
 */
export const CHAT_IMAGE_FETCH_CONCURRENCY = 2;
/**
 * Requests waiting for one of those links. Past it a request is declined `busy`,
 * which its requester settles at once, rather than queued so long that its
 * watchdog fires first. Well above the 7 an 8-cap room can produce.
 */
export const CHAT_IMAGE_MAX_QUEUED_SERVES = 16;
/** Distinct senders contacted at once, so the worst case is 2x2 = 4 fresh negotiations. */
export const CHAT_IMAGE_REQUEST_CONCURRENCY = 2;
/**
 * Per-SESSION cap on images pulled from one sender, keyed on the stable userId
 * so a reconnect can't reset it. 8 peers x this x MAX_CHAT_IMAGE_BYTES is
 * MAX_CHAT_IMAGE_CACHE_BYTES — the disk cap and this are one bound, twice.
 */
export const MAX_CHAT_IMAGE_FETCHES_PER_PEER = 64;
/** Images arrive one message at a time; this coalesces a burst into one request. */
export const CHAT_IMAGE_QUEUE_DEBOUNCE_MS = 1000;
/** The requester's watchdog: silence this long, with no answer and no progress, ends a request. */
export const CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS = 90_000;

export interface PendingImage {
  hash: string;
  mime: ChatImageMime;
  sizeBytes: number;
  /** The sender — the ONLY peer authorized to serve this image (see useChatImages). */
  fromUserId: string;
}

export interface PlannedImageFetch {
  /** Session id — what the request is addressed to. */
  toPeerId: string;
  /** Stable identity of the same peer — what the caller charges the budget against. */
  toUserId: string;
  images: PendingImage[];
}

export interface ImageFetchPlan {
  requests: PlannedImageFetch[];
  /**
   * Hashes with nobody to ask. Returned EXPLICITLY rather than silently skipped:
   * unlike a soundboard clip there is no second possessor to fall through to, so
   * these must settle into the `unavailable` render state or their rows spin
   * forever. This is the settlement invariant applied at the planning layer.
   */
  unreachable: string[];
}

/**
 * Group what is missing by its sender. Unlike the soundboard there is no
 * possessor choice to make — a chat image can only come from the person who
 * posted it — so a sender who has left, or who is over budget, yields
 * `unreachable` rather than a different candidate.
 */
export function planChatImageFetches(
  pending: readonly PendingImage[],
  peerIdByUserId: ReadonlyMap<string, string>,
  fetchedByPeer: ReadonlyMap<string, number> = new Map(),
  maxPerRequest: number = MAX_CHAT_IMAGE_FETCH_HASHES,
  maxPerPeer: number = MAX_CHAT_IMAGE_FETCHES_PER_PEER,
): ImageFetchPlan {
  const seen = new Set<string>();
  const byUser = new Map<string, PendingImage[]>();
  const unreachable: string[] = [];

  for (const image of pending) {
    if (seen.has(image.hash)) continue;
    seen.add(image.hash);
    const peerId = peerIdByUserId.get(image.fromUserId);
    if (!peerId || (fetchedByPeer.get(image.fromUserId) ?? 0) >= maxPerPeer) {
      unreachable.push(image.hash);
      continue;
    }
    const entry = byUser.get(image.fromUserId);
    if (entry) entry.push(image);
    else byUser.set(image.fromUserId, [image]);
  }

  const requests: PlannedImageFetch[] = [];
  for (const [toUserId, images] of byUser) {
    const toPeerId = peerIdByUserId.get(toUserId) as string;
    for (let i = 0; i < images.length; i += maxPerRequest) {
      requests.push({ toPeerId, toUserId, images: images.slice(i, i + maxPerRequest) });
    }
  }
  return { requests, unreachable };
}
