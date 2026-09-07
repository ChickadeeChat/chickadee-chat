import { useRef } from 'react';
import type { ChatImageMime, ClientMessage, ServerMessage } from '@chickadee/shared';
import { createSendLink } from '../webrtc/fileTransferLink';
import { makeBatchFileId } from '../webrtc/fileTransferPolicy';
import { canStartFetch } from '../webrtc/soundboardSyncPolicy';
import { CHAT_IMAGE_FETCH_CONCURRENCY } from '../webrtc/chatImagePolicy';
import type { FileLinkRegistry } from './linkRegistry';

export interface ChatImageServeArgs {
  links: FileLinkRegistry;
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  /**
   * Hash -> mime for images THIS device posted that are still in the live chat
   * buffer. Possessing a hash in the cache is NOT authorization to hand it out:
   * the cache also holds images pulled from other people, in other rooms and
   * other Spaces, which this device is not theirs to redistribute.
   */
  ownImages: ReadonlyMap<string, ChatImageMime>;
}

export interface ChatImageServe {
  handleFetchRequest: (msg: Extract<ServerMessage, { type: 'chat-image-fetch-request' }>) => Promise<void>;
  /** A request was torn down here — drop what it still has queued and free the slots it holds. */
  releaseRequest: (requestId: string) => void;
  /** Serving stops entirely (chat off, room switch, unmount): drop the queue and the in-flight count with it. */
  reset: () => void;
}

/** One image waiting for a free send slot. Queued rather than started, so the cap spans every requester. */
interface QueuedSend {
  rootRequestId: string;
  index: number;
  hash: string;
  mime: ChatImageMime;
  toPeerId: string;
}

/**
 * The sender side: serve images this device posted and still has on screen, and
 * cancel per image for everything it declines, so the requester's slot is freed.
 */
export function useChatImageServe(args: ChatImageServeArgs): ChatImageServe {
  const { links, send, iceServers, enabled, ownImages } = args;
  const { linksRef, closeLink } = links;

  const sendRef = useRef(send);
  sendRef.current = send;
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  // A ref, not an effect dependency: this gates the SENDER side only, so a new
  // message must never re-run the requester's planning.
  const ownImagesRef = useRef(ownImages);
  ownImagesRef.current = ownImages;

  /**
   * Derived ids of the send links currently open, and the images still waiting
   * for one. Both are hook-level, so CHAT_IMAGE_FETCH_CONCURRENCY bounds this
   * device's uploads across every requester at once rather than per request.
   * Scoped per request it multiplied by the room: one posted image reaches all
   * 7 peers at the same instant, each arms its own CHAT_IMAGE_QUEUE_DEBOUNCE_MS
   * from that instant, so their requests land together and the poster opened a
   * send link per peer — up to MAX_CHAT_IMAGE_BYTES each, on the uplink already
   * carrying their voice and, possibly, the stage.
   */
  const activeSendIdsRef = useRef<Set<string>>(new Set());
  const sendQueueRef = useRef<QueuedSend[]>([]);

  const drainSendQueue = (): void => {
    while (
      canStartFetch(activeSendIdsRef.current.size, CHAT_IMAGE_FETCH_CONCURRENCY) &&
      sendQueueRef.current.length > 0
    ) {
      const next = sendQueueRef.current.shift() as QueuedSend;
      const derivedId = makeBatchFileId(next.rootRequestId, next.index);
      activeSendIdsRef.current.add(derivedId);
      void startSendLink(next.rootRequestId, next.index, next.hash, next.mime, next.toPeerId, () => {
        activeSendIdsRef.current.delete(derivedId);
        drainSendQueue();
      });
    }
  };

  /**
   * The counter can only self-heal through a link's own callbacks, and the
   * fetch-cancel dispatch closes matching links WITHOUT settling them — which,
   * now that the cap is global, would strand a slot for the session instead of
   * for one request. Matches the same two id forms that dispatch does, since a
   * cancel may name a whole request or a single image of one.
   */
  const releaseRequest = (requestId: string): void => {
    const prefix = `${requestId}:`;
    const matches = (id: string): boolean => id === requestId || id.startsWith(prefix);
    sendQueueRef.current = sendQueueRef.current.filter(
      (s) => !matches(makeBatchFileId(s.rootRequestId, s.index)),
    );
    for (const id of activeSendIdsRef.current) if (matches(id)) activeSendIdsRef.current.delete(id);
    drainSendQueue();
  };

  const reset = (): void => {
    sendQueueRef.current = [];
    activeSendIdsRef.current.clear();
  };

  /**
   * Tell the requester this ONE image isn't coming, using its derived id. Every
   * path that declines to open a send link must call this, or the requester's
   * per-image callback never fires and its slot is held for the session.
   */
  const cancelServedImage = (rootRequestId: string, index: number, toPeerId: string): void => {
    sendRef.current({
      type: 'chat-image-fetch-cancel',
      to: toPeerId,
      requestId: makeBatchFileId(rootRequestId, index),
      reason: 'unavailable',
    });
  };

  const startSendLink = async (
    rootRequestId: string,
    index: number,
    hash: string,
    mime: ChatImageMime,
    toPeerId: string,
    onSettled: () => void,
  ): Promise<void> => {
    const derivedId = makeBatchFileId(rootRequestId, index);
    if (linksRef.current.has(derivedId) || !window.chickadee) {
      cancelServedImage(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    const bytes = await window.chickadee.chatImages.read(hash, mime);
    if (!bytes) {
      // Vanished between the probe and the read (a cache sweep, or the user
      // cleared it). Silent to the USER, never to the requester.
      cancelServedImage(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
    const file = new File([bytes as Uint8Array<ArrayBuffer>], hash);
    let settled = false;
    const settleOnce = (): void => {
      if (settled) return;
      settled = true;
      closeLink(derivedId);
      onSettled();
    };
    const link = createSendLink({
      transferId: derivedId,
      payloads: [async () => file],
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'chat-image-fetch-signal', to: toPeerId, requestId: derivedId, ...payload }),
      cb: { onProgress: () => {}, onDone: settleOnce, onError: settleOnce, onPeerCancel: settleOnce },
    });
    linksRef.current.set(derivedId, link);
  };

  // Two gates, in this order, BEFORE the cache is consulted:
  //   1. enabled — chat off must stop SERVING, not merely stop sending, or a
  //      peer who saw the message keeps pulling successfully.
  //   2. ownImages — possession is not authorization. It also stops the request
  //      doubling as an existence oracle: a hash failing the filter is
  //      indistinguishable from one this device never had.
  const handleFetchRequest = async (
    msg: Extract<ServerMessage, { type: 'chat-image-fetch-request' }>,
  ): Promise<void> => {
    if (!enabledRef.current || !window.chickadee) return;
    const bridge = window.chickadee;
    const shareable = msg.hashes.map((hash) => ownImagesRef.current.get(hash) ?? null);
    // Probe only the shareable hashes in one batch, then scatter the answers back
    // onto their ORIGINAL positions: an index into msg.hashes becomes the derived
    // transfer id, so a misalignment would serve one image's bytes under another's.
    const probeAt = shareable.flatMap((mime, index) => (mime === null ? [] : [index]));
    const probed = await bridge.chatImages.hasMany(
      probeAt.map((index) => ({ hash: msg.hashes[index], mime: shareable[index] as ChatImageMime })),
    );
    const haveResults = msg.hashes.map(() => false);
    probeAt.forEach((originalIndex, i) => {
      haveResults[originalIndex] = probed[i] ?? false;
    });
    const servable = msg.hashes
      .map((hash, index) =>
        haveResults[index] ? { hash, index, mime: shareable[index] as ChatImageMime } : null,
      )
      .filter((v): v is { hash: string; index: number; mime: ChatImageMime } => v !== null);

    if (servable.length === 0) {
      // Nothing to send at all — one root-id cancel settles the whole request.
      sendRef.current({
        type: 'chat-image-fetch-cancel',
        to: msg.from,
        requestId: msg.requestId,
        reason: 'unavailable',
      });
      return;
    }

    // PARTIAL servability must be reported per image: say nothing about a hash we
    // are not sending and the requester waits on a link that is never created.
    for (const index of msg.hashes.keys()) {
      if (haveResults[index]) continue;
      cancelServedImage(msg.requestId, index, msg.from);
    }

    for (const { hash, index, mime } of servable) {
      sendQueueRef.current.push({ rootRequestId: msg.requestId, index, hash, mime, toPeerId: msg.from });
    }
    drainSendQueue();
  };

  return { handleFetchRequest, releaseRequest, reset };
}
