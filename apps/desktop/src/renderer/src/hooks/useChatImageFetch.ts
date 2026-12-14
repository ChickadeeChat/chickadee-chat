import type { RefObject } from 'react';
import type { ChatImageMeta } from '@chickadee/shared';
import { cacheWriteIo } from '../lib/saveIo';
import { readPresence } from '../lib/presence';
import type { Pull } from '../webrtc/pull';
import type { ReceiverIo } from '../webrtc/transferQueue';
import { CHAT_IMAGE_QUEUE_DEBOUNCE_MS, planChatImageFetches, type PendingImage } from '../webrtc/chatImagePolicy';

/** How a chat row renders its image. `hidden` is the whole feature switched off. */
export type ChatImageState = 'ready' | 'loading' | 'manual' | 'unavailable' | 'hidden';

export type ChatImageMode = 'auto' | 'manual' | 'off';

export interface ChatImageFetchInputs {
  enabled: boolean;
  mode: ChatImageMode;
}

export interface ChatImageFetch {
  /** Note an image that just ARRIVED live; queues it when the mode is 'auto'. */
  queueFromMessage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Explicit user request: the click-to-load path and the retry. Queues regardless of mode. */
  loadImage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Probe the cache for images already on disk (restored history, or a mode change). */
  probe: (images: readonly ChatImageMeta[]) => void;
  stateFor: (hash: string) => ChatImageState;
  /** Follows the cache's own pushes; returns the unsubscribe. */
  watchCache: () => () => void;
  reset: () => void;
}

const cacheIo = ({ hash, mime }: PendingImage): ReceiverIo => {
  const { cache } = window.chickadee.chatImages;
  return cacheWriteIo(cache, hash, () => cache.beginWrite(hash, mime));
};

/**
 * The requester side of the chat image pull: ask the SENDER for what is missing,
 * write accepted bytes into the local cache, and report a render state per hash.
 *
 * There is no effect over presence at all: the queue is imperative and reads
 * the latest roster once per drain.
 */
export function createChatImageFetch(
  inputs: RefObject<ChatImageFetchInputs>,
  pull: Pull<'chat-image'>,
  changed: () => void,
): ChatImageFetch {
  const cached = new Set<string>();
  /** Queued or in flight: the `loading` state, and what stops a hash being planned twice. */
  const requested = new Set<string>();
  /** Settled with no bytes. Retryable by hand; never re-planned automatically. */
  const failed = new Set<string>();
  const probed = new Set<string>();
  /** Bumped by a Clear, so a probe that started before it is dropped. */
  let generation = 0;
  /** Images pulled from each sender this session, keyed on the STABLE userId. */
  const fetchedByPeer = new Map<string, number>();
  /** Waiting for the next drain: coalesces a burst of messages into one request. */
  let pending: PendingImage[] = [];
  let drainTimer: ReturnType<typeof setTimeout> | null = null;

  const off = (): boolean => !inputs.current.enabled || inputs.current.mode === 'off';

  const landed = (hash: string): void => {
    cached.add(hash);
    requested.delete(hash);
    failed.delete(hash);
    changed();
  };

  // Never retried automatically: the same fire-and-forget posture as chat
  // itself, but `unavailable` offers a retry button.
  const missed = (hash: string): void => {
    if (cached.has(hash)) return;
    requested.delete(hash);
    failed.add(hash);
    changed();
  };

  const drain = (): void => {
    drainTimer = null;
    const queue = pending;
    pending = [];
    if (queue.length === 0 || off()) return;

    const peerIdByUserId = new Map<string, string>();
    // The whole Space, not the room: a poster in another room or the lobby is
    // still reachable, since the fetch relay is Space-wide.
    for (const { peer, leftAt } of readPresence().spacePresence) {
      if (leftAt === undefined && !peerIdByUserId.has(peer.userId)) peerIdByUserId.set(peer.userId, peer.id);
    }
    const { requests, unreachable } = planChatImageFetches(queue, peerIdByUserId, fetchedByPeer);
    for (const hash of unreachable) missed(hash);
    // Charged to the budget at QUEUE time, not send time: a queued request has
    // already committed to pulling those bytes.
    for (const { toPeerId, toUserId, images } of requests) {
      fetchedByPeer.set(toUserId, (fetchedByPeer.get(toUserId) ?? 0) + images.length);
      pull.request({
        to: toPeerId,
        body: { hashes: images.map((image) => image.hash) },
        payloads: images.map((image) => ({ size: image.sizeBytes, io: cacheIo(image) })),
        on: {
          payload: (index, ok) => (ok ? landed : missed)(images[index].hash),
          fail: (_failure, outstanding) => {
            for (const index of outstanding) missed(images[index].hash);
          },
        },
      });
    }
  };

  const enqueue = (image: ChatImageMeta, fromUserId: string): void => {
    if (off() || cached.has(image.hash) || requested.has(image.hash)) return;
    failed.delete(image.hash);
    requested.add(image.hash);
    pending.push({ ...image, fromUserId });
    changed();
    drainTimer ??= setTimeout(drain, CHAT_IMAGE_QUEUE_DEBOUNCE_MS);
  };

  return {
    queueFromMessage(image, fromUserId) {
      if (inputs.current.mode === 'auto') enqueue(image, fromUserId);
    },
    loadImage: enqueue,
    /**
     * One batched cache probe per set of hashes never seen before. This is what
     * makes a RESTORED message whose bytes are still on disk render immediately:
     * restored images are deliberately never auto-queued (silently re-pulling 200
     * of them on every room entry is exactly what the TTL exists to avoid), so a
     * probe is the only thing that can resolve them.
     */
    probe(images) {
      const unknown = images.filter((image) => !probed.has(image.hash));
      if (unknown.length === 0) return;
      for (const image of unknown) probed.add(image.hash);
      const gen = generation;
      void window.chickadee.chatImages
        .hasMany(unknown.map((image) => ({ hash: image.hash, mime: image.mime })))
        .then((results) => {
          if (gen !== generation) return;
          const found = unknown.filter((_, i) => results[i]);
          for (const image of found) cached.add(image.hash);
          if (found.length > 0) changed();
        });
    },
    stateFor(hash) {
      if (off()) return 'hidden';
      if (cached.has(hash)) return 'ready';
      if (requested.has(hash)) return 'loading';
      // Only a real attempt that came back with nothing, so its "Retry" is honest.
      if (failed.has(hash)) return 'unavailable';
      // Never attempted: manual mode, restored history (deliberately not re-pulled),
      // or a cache the user just cleared. None of those are failures, so they offer
      // to load rather than reporting an error the reader cannot act on: clearing
      // the cache is a deliberate act, and "unavailable, retry" reads as a fault.
      return 'manual';
    },
    watchCache() {
      const { cache, storage } = window.chickadee.chatImages;
      // `cached` and `probed` are shortcuts around the cache probe that a clear
      // makes false. `requested` stays: an image on its way lands after the
      // Clear, and dropping it would ask the sender for it a second time.
      const offCleared = storage.onCleared(() => {
        generation += 1;
        cached.clear();
        failed.clear();
        probed.clear();
        fetchedByPeer.clear();
        changed();
      });
      // A completed fetch doesn't change what the panel last probed, so without
      // this its placeholder would stay put until something else forced a re-probe.
      const offAdded = cache.onAdded((hash) => {
        probed.add(hash);
        landed(hash);
      });
      return () => {
        offCleared();
        offAdded();
      };
    },
    reset() {
      if (drainTimer !== null) clearTimeout(drainTimer);
      drainTimer = null;
      pending = [];
      requested.clear();
      changed();
    },
  };
}
