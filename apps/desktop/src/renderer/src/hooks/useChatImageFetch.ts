import { useEffect, useRef, useState } from 'react';
import type { ChatImageMeta, ClientMessage, Peer } from '@chickadee/shared';
import { createReceiveLink } from '../webrtc/fileTransferLink';
import { makeBatchFileId, parseBatchFileId } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';
import { nextRequestsToStart } from '../webrtc/soundboardSyncPolicy';
import {
  CHAT_IMAGE_QUEUE_DEBOUNCE_MS,
  CHAT_IMAGE_REQUEST_CONCURRENCY,
  CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS,
  planChatImageFetches,
  type PendingImage,
  type PlannedImageFetch,
} from '../webrtc/chatImagePolicy';
import type { FileLinkRegistry } from './linkRegistry';

/** How a chat row renders its image. `hidden` is the whole feature switched off. */
export type ChatImageState = 'ready' | 'loading' | 'manual' | 'unavailable' | 'hidden';

export type ChatImageMode = 'auto' | 'manual' | 'off';

interface PendingRequest {
  toPeerId: string;
  /** index-aligned with the hashes sent in the original chat-image-fetch-request. */
  images: PendingImage[];
  remaining: number;
  /** Indices already counted, so a stale per-image cancel racing that image's completion can't settle the request early. */
  settled: Set<number>;
  idleTimer: ReturnType<typeof setTimeout>;
}

export interface ChatImageFetchArgs {
  links: FileLinkRegistry;
  peers: Peer[];
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  mode: ChatImageMode;
  enabled: boolean;
}

export interface ChatImageFetch {
  /** Note an image that just ARRIVED live; queues it when the mode is 'auto'. */
  queueFromMessage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Explicit user request — the click-to-load path and the retry. Queues regardless of mode. */
  loadImage: (image: ChatImageMeta, fromUserId: string) => void;
  /** Probe the cache for images already on disk (hydrated history, or a mode change). */
  probe: (images: readonly ChatImageMeta[]) => void;
  stateFor: (hash: string) => ChatImageState;
  createLinkForSignal: (derivedId: string, fromPeerId: string) => void;
  handleImageCancel: (requestId: string) => boolean;
  settleWholeRequest: (requestId: string) => void;
  reset: () => void;
}

/**
 * The requester side of the chat image pull: ask the SENDER for what is missing,
 * write accepted bytes into the local cache, and report a render state per hash.
 *
 * Settlement invariant, inherited from the soundboard sync: every hash in a
 * request produces exactly one settlement here. Per-image link callbacks cover
 * the normal paths, the sender's derived-id cancel covers what it declines, and
 * the rearmed idle watchdog covers what no message can (sender left mid-request).
 *
 * Unlike the soundboard there is no effect over `peers` at all — the queue is
 * imperative and reads `peersRef` once per drain — which sidesteps the
 * identity-keying trap (`applyPresenceUpdate` rebuilds `peers` on every VAD
 * edge) by construction rather than by signature.
 */
export function useChatImageFetch(args: ChatImageFetchArgs): ChatImageFetch {
  const { links, peers, send, iceServers, mode, enabled } = args;
  const { linksRef, closeLink } = links;

  const cachedHashesRef = useRef<Set<string>>(new Set());
  /** Queued or in-flight — the `loading` state, and what stops a hash being planned twice. */
  const requestedHashesRef = useRef<Set<string>>(new Set());
  /** Settled with no bytes. Retryable by hand; never re-planned automatically. */
  const failedHashesRef = useRef<Set<string>>(new Set());
  const pendingRequestsRef = useRef<Map<string, PendingRequest>>(new Map());
  const queuedPlanRef = useRef<PlannedImageFetch[]>([]);
  const activeRequestPeersRef = useRef<Set<string>>(new Set());
  /** Images pulled from each sender this session, keyed on the STABLE userId. */
  const fetchedByPeerRef = useRef<Map<string, number>>(new Map());
  /** Waiting for the next drain — coalesces a burst of messages into one request. */
  const pendingImagesRef = useRef<PendingImage[]>([]);
  const drainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const probedRef = useRef<Set<string>>(new Set());
  /** Bumped whenever a hash changes state, so the panel re-renders. The sets themselves are refs. */
  const [, setVersion] = useState(0);
  const bump = (): void => setVersion((n) => n + 1);

  const peersRef = useRef(peers);
  peersRef.current = peers;
  const sendRef = useRef(send);
  sendRef.current = send;
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const armIdleTimer = (rootRequestId: string): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      const prefix = `${rootRequestId}:`;
      for (const id of [...linksRef.current.keys()]) {
        if (id.startsWith(prefix)) closeLink(id);
      }
      failWholeRequest(rootRequestId);
    }, CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS);

  /** Everything still outstanding in a request that died as a UNIT becomes retryable. */
  const failWholeRequest = (rootRequestId: string): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (pending) {
      for (const image of pending.images) {
        if (cachedHashesRef.current.has(image.hash)) continue;
        requestedHashesRef.current.delete(image.hash);
        failedHashesRef.current.add(image.hash);
      }
    }
    settleRequest(rootRequestId);
    bump();
  };

  const settleRequest = (rootRequestId: string): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending) return;
    clearTimeout(pending.idleTimer);
    pendingRequestsRef.current.delete(rootRequestId);
    activeRequestPeersRef.current.delete(pending.toPeerId);
    startNextRequests();
  };

  /** Idempotent per index — the sender's per-image cancel and that image's own link callback are independent messages. */
  const settleRequestImage = (rootRequestId: string, index: number): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending || pending.settled.has(index)) return;
    pending.settled.add(index);
    pending.remaining -= 1;
    if (pending.remaining <= 0) {
      settleRequest(rootRequestId);
      return;
    }
    // Progress, so the sender is alive — restart the watchdog rather than
    // letting one slow request time out mid-flight.
    clearTimeout(pending.idleTimer);
    pending.idleTimer = armIdleTimer(rootRequestId);
  };

  const startNextRequests = (): void => {
    const toStart = nextRequestsToStart(
      queuedPlanRef.current,
      activeRequestPeersRef.current,
      CHAT_IMAGE_REQUEST_CONCURRENCY,
    );
    if (toStart.length === 0) return;
    queuedPlanRef.current = queuedPlanRef.current.filter((r) => !toStart.includes(r));
    for (const request of toStart) {
      activeRequestPeersRef.current.add(request.toPeerId);
      const requestId = crypto.randomUUID();
      pendingRequestsRef.current.set(requestId, {
        toPeerId: request.toPeerId,
        images: request.images,
        remaining: request.images.length,
        settled: new Set(),
        idleTimer: armIdleTimer(requestId),
      });
      sendRef.current({
        type: 'chat-image-fetch-request',
        to: request.toPeerId,
        requestId,
        hashes: request.images.map((i) => i.hash),
      });
    }
  };

  const drain = (): void => {
    drainTimerRef.current = null;
    const queue = pendingImagesRef.current;
    pendingImagesRef.current = [];
    if (queue.length === 0 || !enabledRef.current || modeRef.current === 'off') return;

    // Read peers ONCE, here, rather than depending on the array (see the hook doc).
    const peerIdByUserId = new Map<string, string>();
    for (const peer of peersRef.current) {
      if (!peerIdByUserId.has(peer.userId)) peerIdByUserId.set(peer.userId, peer.id);
    }
    const { requests, unreachable } = planChatImageFetches(queue, peerIdByUserId, fetchedByPeerRef.current);

    for (const hash of unreachable) {
      requestedHashesRef.current.delete(hash);
      failedHashesRef.current.add(hash);
    }
    // Marked requested and charged to the budget at QUEUE time, not send time:
    // a queued request has already committed to pulling those bytes.
    for (const request of requests) {
      for (const image of request.images) requestedHashesRef.current.add(image.hash);
      fetchedByPeerRef.current.set(
        request.toUserId,
        (fetchedByPeerRef.current.get(request.toUserId) ?? 0) + request.images.length,
      );
    }
    queuedPlanRef.current = [...queuedPlanRef.current, ...requests];
    startNextRequests();
    bump();
  };

  const enqueue = (image: ChatImageMeta, fromUserId: string): void => {
    if (!enabledRef.current || modeRef.current === 'off') return;
    if (cachedHashesRef.current.has(image.hash) || requestedHashesRef.current.has(image.hash)) return;
    if (pendingImagesRef.current.some((p) => p.hash === image.hash)) return;
    failedHashesRef.current.delete(image.hash);
    requestedHashesRef.current.add(image.hash);
    pendingImagesRef.current.push({ ...image, fromUserId });
    bump();
    if (drainTimerRef.current === null) {
      drainTimerRef.current = setTimeout(drain, CHAT_IMAGE_QUEUE_DEBOUNCE_MS);
    }
  };

  const queueFromMessage = (image: ChatImageMeta, fromUserId: string): void => {
    if (modeRef.current !== 'auto') return;
    enqueue(image, fromUserId);
  };

  const loadImage = (image: ChatImageMeta, fromUserId: string): void => enqueue(image, fromUserId);

  /**
   * One batched cache probe per set of hashes never seen before. This is what
   * makes a RESTORED message whose bytes are still on disk render immediately —
   * restored images are deliberately never auto-queued (silently re-pulling 200
   * of them on every room entry is exactly what the TTL exists to avoid), so a
   * probe is the only thing that can resolve them.
   */
  const probe = (images: readonly ChatImageMeta[]): void => {
    const bridge = window.chickadee;
    if (!bridge) return;
    const unknown = images.filter((i) => !probedRef.current.has(i.hash));
    if (unknown.length === 0) return;
    for (const image of unknown) probedRef.current.add(image.hash);
    void bridge.chatImages
      .hasMany(unknown.map((i) => ({ hash: i.hash, mime: i.mime })))
      .then((results) => {
        let changed = false;
        unknown.forEach((image, i) => {
          if (results[i]) {
            cachedHashesRef.current.add(image.hash);
            changed = true;
          }
        });
        if (changed) bump();
      });
  };

  const stateFor = (hash: string): ChatImageState => {
    if (!enabled || mode === 'off') return 'hidden';
    if (cachedHashesRef.current.has(hash)) return 'ready';
    if (requestedHashesRef.current.has(hash)) return 'loading';
    // Only a real attempt that came back with nothing, so its "Retry" is honest.
    if (failedHashesRef.current.has(hash)) return 'unavailable';
    // Never attempted: manual mode, restored history (deliberately not re-pulled),
    // or a cache the user just cleared. None of those are failures, so they offer
    // to load rather than reporting an error the reader cannot act on — clearing
    // the cache is a deliberate act, and "unavailable, retry" reads as a fault.
    return 'manual';
  };

  // Both hash sets are in-memory shortcuts around the cache probe, so after a
  // clear they claim images that no longer exist on disk.
  useEffect(() => {
    return window.chickadee?.chatImages.storage.onCleared(() => {
      cachedHashesRef.current.clear();
      requestedHashesRef.current.clear();
      failedHashesRef.current.clear();
      probedRef.current.clear();
      fetchedByPeerRef.current.clear();
      bump();
    });
  }, []);

  // A completed fetch doesn't change what the panel last probed, so without this
  // its placeholder would stay put until something else forced a re-probe.
  useEffect(() => {
    return window.chickadee?.chatImages.cache.onAdded((hash) => {
      cachedHashesRef.current.add(hash);
      requestedHashesRef.current.delete(hash);
      failedHashesRef.current.delete(hash);
      probedRef.current.add(hash);
      bump();
    });
  }, []);

  const createReceiveLinkFor = (
    rootRequestId: string,
    index: number,
    image: PendingImage,
    fromPeerId: string,
  ): void => {
    const derivedId = makeBatchFileId(rootRequestId, index);
    if (linksRef.current.has(derivedId) || !window.chickadee) return;
    const bridge = window.chickadee;
    let opened = false;
    const ensureStream = async (): Promise<void> => {
      if (opened) return;
      const ok = await bridge.chatImages.cache.beginWrite(image.hash, image.mime);
      if (!ok) throw new Error('cache write rejected');
      opened = true;
    };
    const io: ReceiverIo = {
      write: async (chunk) => {
        await ensureStream();
        return bridge.chatImages.cache.writeChunk(image.hash, chunk);
      },
      finish: async () => {
        await ensureStream();
        await bridge.chatImages.cache.endWrite(image.hash);
      },
      abort: () => (opened ? bridge.chatImages.cache.abortWrite(image.hash) : Promise.resolve()),
    };
    // A failed pull is never retried automatically — same fire-and-forget posture
    // as chat itself — but it becomes `unavailable`, which offers a retry button.
    const settleFailed = (): void => {
      requestedHashesRef.current.delete(image.hash);
      failedHashesRef.current.add(image.hash);
      closeLink(derivedId);
      settleRequestImage(rootRequestId, index);
      bump();
    };
    const link = createReceiveLink({
      transferId: derivedId,
      payloads: [{ size: image.sizeBytes, io }],
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'chat-image-fetch-signal', to: fromPeerId, requestId: derivedId, ...payload }),
      cb: {
        onProgress: () => {},
        onDone: () => {
          // endWrite's own push already marked it cached; this covers the state
          // machine locally so the row never flickers through `unavailable`.
          cachedHashesRef.current.add(image.hash);
          requestedHashesRef.current.delete(image.hash);
          failedHashesRef.current.delete(image.hash);
          closeLink(derivedId);
          settleRequestImage(rootRequestId, index);
          bump();
        },
        onError: settleFailed,
        onPeerCancel: settleFailed,
      },
    });
    linksRef.current.set(derivedId, link);
  };

  const createLinkForSignal = (derivedId: string, fromPeerId: string): void => {
    const parsed = parseBatchFileId(derivedId);
    if (!parsed) return;
    const pending = pendingRequestsRef.current.get(parsed.batchId);
    const image = pending?.images[parsed.index];
    if (!image) return;
    createReceiveLinkFor(parsed.batchId, parsed.index, image, fromPeerId);
  };

  const handleImageCancel = (requestId: string): boolean => {
    const derived = parseBatchFileId(requestId);
    const pending = derived ? pendingRequestsRef.current.get(derived.batchId) : undefined;
    if (!derived || !pending) return false;
    closeLink(requestId);
    const image = pending.images[derived.index];
    if (image && !cachedHashesRef.current.has(image.hash)) {
      requestedHashesRef.current.delete(image.hash);
      failedHashesRef.current.add(image.hash);
    }
    settleRequestImage(derived.batchId, derived.index);
    bump();
    return true;
  };

  const settleWholeRequest = (requestId: string): void => failWholeRequest(requestId);

  const reset = (): void => {
    for (const pending of pendingRequestsRef.current.values()) clearTimeout(pending.idleTimer);
    pendingRequestsRef.current.clear();
    if (drainTimerRef.current !== null) clearTimeout(drainTimerRef.current);
    drainTimerRef.current = null;
    pendingImagesRef.current = [];
    requestedHashesRef.current.clear();
    queuedPlanRef.current = [];
    activeRequestPeersRef.current.clear();
    bump();
  };

  return {
    queueFromMessage,
    loadImage,
    probe,
    stateFor,
    createLinkForSignal,
    handleImageCancel,
    settleWholeRequest,
    reset,
  };
}
