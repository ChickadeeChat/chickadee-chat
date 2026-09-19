import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatImageMeta, ChatImageMime, ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import { createPull, type ServeStart } from '../webrtc/pull';
import {
  CHAT_IMAGE_FETCH_CONCURRENCY,
  CHAT_IMAGE_MAX_QUEUED_SERVES,
  CHAT_IMAGE_REQUEST_CONCURRENCY,
  CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS,
} from '../webrtc/chatImagePolicy';
import { createChatImageFetch, type ChatImageMode, type ChatImageState } from './useChatImageFetch';

export interface ChatImagesArgs {
  peers: Peer[];
  send: (message: ClientMessage) => void;
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  iceServers: RTCIceServer[];
  /** The master chat switch. Off stops serving as well as fetching. */
  enabled: boolean;
  mode: ChatImageMode;
  /** Clearing the live buffer retracts every authorization with it, so an outbound send for the room just left must go too. */
  roomId: string | null;
  /** Hash -> mime for images THIS device posted that are still in the live buffer. */
  ownImages: ReadonlyMap<string, ChatImageMime>;
}

export interface ChatImages {
  queueFromMessage: (image: ChatImageMeta, fromUserId: string) => void;
  loadImage: (image: ChatImageMeta, fromUserId: string) => void;
  probe: (images: readonly ChatImageMeta[]) => void;
  /** A new function whenever an image's state changes, so a memo keyed on it recomputes; otherwise stable. */
  stateFor: (hash: string) => ChatImageState;
}

/**
 * Served index-aligned with the request: payload order is all that names an
 * image on the wire, so an image this device no longer has rides as a skip
 * rather than shifting the rest onto the wrong hashes.
 */
async function serveImages(hashes: string[], own: ReadonlyMap<string, ChatImageMime>): Promise<ServeStart> {
  const bridge = window.chickadee.chatImages;
  const probeAt = hashes.flatMap((hash, index) => (own.has(hash) ? [index] : []));
  const probed = await bridge.hasMany(
    probeAt.map((index) => ({ hash: hashes[index], mime: own.get(hashes[index]) as ChatImageMime })),
  );
  const mimes = hashes.map((): ChatImageMime | null => null);
  probeAt.forEach((index, i) => {
    if (probed[i]) mimes[index] = own.get(hashes[index]) ?? null;
  });
  if (!mimes.some(Boolean)) return { decline: 'unavailable' };
  return {
    payloads: hashes.map((hash, index) => async () => {
      const mime = mimes[index];
      if (!mime) return null;
      const bytes = await bridge.read(hash, mime);
      // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
      return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : null;
    }),
  };
}

function createChatImages(argsRef: RefObject<ChatImagesArgs>, changed: () => void) {
  const pull = createPull({
    family: 'chat-image',
    send: (message) => argsRef.current.send(message),
    iceServers: () => argsRef.current.iceServers,
    idleTimeoutMs: CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS,
    requestConcurrency: CHAT_IMAGE_REQUEST_CONCURRENCY,
    pools: { default: { concurrency: CHAT_IMAGE_FETCH_CONCURRENCY, maxQueued: CHAT_IMAGE_MAX_QUEUED_SERVES } },
    // Possession is not authorization: the cache also holds images pulled from
    // other people, in other rooms and other Spaces. Asked again at start, since
    // "Delete for me" or a room switch can retract an image while it waits.
    onRequest: ({ hashes }) =>
      hashes.some((hash) => argsRef.current.ownImages.has(hash))
        ? { start: () => serveImages(hashes, argsRef.current.ownImages) }
        : { decline: 'unavailable' },
  });
  const fetch = createChatImageFetch(argsRef, pull, changed);
  return {
    pull,
    fetch,
    reset(): void {
      pull.reset();
      fetch.reset();
    },
  };
}

/**
 * Chat images are pulled from whoever posted them, on the `chat-image-fetch-*`
 * family; only the planning, the render state and the cache-backed IO are chat's
 * own. Built once per mount, like the shared-folder hooks: App re-renders on
 * every speaking change, and a fresh object per render reached every memoized
 * chat row through ChatPanel's callbacks.
 */
export function useChatImages(args: ChatImagesArgs): ChatImages {
  const argsRef = useRef(args);
  argsRef.current = args;
  const [version, setVersion] = useState(0);
  const [images] = useState(() => createChatImages(argsRef, () => setVersion((n) => n + 1)));
  const { subscribe, enabled, mode, roomId } = args;

  useEffect(
    () =>
      subscribe((msg) => {
        if (argsRef.current.enabled && argsRef.current.mode !== 'off') images.pull.handle(msg);
      }),
    [subscribe, images],
  );

  // Off means off: close everything in flight, not just "stop starting". An
  // in-flight send would otherwise keep uploading an image the user just
  // stopped sharing by turning chat off.
  useEffect(() => {
    if (enabled && mode !== 'off') return;
    images.reset();
  }, [enabled, mode, images]);

  // A room change empties the live buffer, which retracts every authorization at
  // once — so an outbound send for the room just left must go with it.
  useEffect(() => images.reset, [roomId, images]);

  useEffect(() => images.fetch.watchCache(), [images]);

  const stateFor = useCallback(
    (hash: string) => images.fetch.stateFor(hash),
    // The sets it reads live in the fetch; `version` is how a change there shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [images, version, enabled, mode],
  );
  const { queueFromMessage, loadImage, probe } = images.fetch;
  return { queueFromMessage, loadImage, probe, stateFor };
}
