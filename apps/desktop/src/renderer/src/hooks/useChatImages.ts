import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatImageMeta, ChatImageMime, NonMirrorMessage, ServerMessage } from '@chickadee/shared';
import { createPull, serveFromCache, watchGoneSessions, type ServeStart } from '../webrtc/pull';
import {
  CHAT_IMAGE_FETCH_CONCURRENCY,
  CHAT_IMAGE_MAX_QUEUED_SERVES,
  CHAT_IMAGE_REQUEST_CONCURRENCY,
  CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS,
} from '../webrtc/chatImagePolicy';
import { createChatImageFetch, type ChatImageMode, type ChatImageState } from './useChatImageFetch';
import { readPresence } from '../lib/presence';
import { allowsDirectLink } from '../lib/spaceCipher';

export interface ChatImagesArgs {
  send: (message: NonMirrorMessage) => void;
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  iceServers: RTCIceServer[];
  /** The master chat switch. Off stops serving as well as fetching. */
  enabled: boolean;
  mode: ChatImageMode;
  /** A Space change empties the live buffers and retracts every authorization with them, so an outbound send for the Space just left must go too. A room change leaves the Space log standing. */
  spaceId: string | null;
  /** Images THIS device posted that are still in a live buffer, by hash. */
  ownImages: ReadonlyMap<string, OwnChatImage>;
}

/** `members` set: a whisper's image, served to the userIds of its thread alone. */
export interface OwnChatImage {
  mime: ChatImageMime;
  members?: readonly string[];
}

/** What one requester may pull, by hash. */
function servableTo(own: ReadonlyMap<string, OwnChatImage>, fromPeerId: string): Map<string, ChatImageMime> {
  const userId = readPresence().spacePresence.find((p) => p.peer.id === fromPeerId)?.peer.userId;
  const out = new Map<string, ChatImageMime>();
  for (const [hash, image] of own) {
    if (!image.members || (userId && image.members.includes(userId))) out.set(hash, image.mime);
  }
  return out;
}

export interface ChatImages {
  queueFromMessage: (image: ChatImageMeta, fromUserId: string) => void;
  loadImage: (image: ChatImageMeta, fromUserId: string) => void;
  probe: (images: readonly ChatImageMeta[]) => void;
  /** A new function whenever an image's state changes, so a memo keyed on it recomputes; otherwise stable. */
  stateFor: (hash: string) => ChatImageState;
}

function serveOwnImages(hashes: string[], own: ReadonlyMap<string, ChatImageMime>): Promise<ServeStart> {
  const bridge = window.chickadee.chatImages;
  return serveFromCache(hashes, {
    owns: (hash) => own.has(hash),
    has: (held) => bridge.hasMany(held.map((hash) => ({ hash, mime: own.get(hash) as ChatImageMime }))),
    read: (hash) => bridge.read(hash, own.get(hash) as ChatImageMime),
  });
}

function createChatImages(argsRef: RefObject<ChatImagesArgs>, changed: () => void) {
  const pull = createPull({
    family: 'chat-image',
    send: (message) => argsRef.current.send(message),
    iceServers: () => argsRef.current.iceServers,
    idleTimeoutMs: CHAT_IMAGE_REQUEST_IDLE_TIMEOUT_MS,
    requestConcurrency: CHAT_IMAGE_REQUEST_CONCURRENCY,
    mayLink: allowsDirectLink,
    pools: { default: { concurrency: CHAT_IMAGE_FETCH_CONCURRENCY, maxQueued: CHAT_IMAGE_MAX_QUEUED_SERVES } },
    // Possession is not authorization: the cache also holds images pulled from
    // other people, in other rooms and other Spaces. Asked again at start, since
    // "Delete for me" or a room switch can retract an image while it waits.
    // A whisper's image is asked per requester: only its thread may pull it.
    onRequest: ({ hashes, from }) =>
      hashes.some((hash) => servableTo(argsRef.current.ownImages, from).has(hash))
        ? { key: from, start: () => serveOwnImages(hashes, servableTo(argsRef.current.ownImages, from)) }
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
 * own. Built once per mount, like the shared-folder hooks: App re-renders
 * often, and a fresh `loadImage` per render would rebuild the actions object
 * ChatPanel hands every memoized chat row.
 */
export function useChatImages(args: ChatImagesArgs): ChatImages {
  const argsRef = useRef(args);
  argsRef.current = args;
  const [version, setVersion] = useState(0);
  const [images] = useState(() => createChatImages(argsRef, () => setVersion((n) => n + 1)));
  const { subscribe, enabled, mode, spaceId } = args;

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

  // A Space change empties the live buffers, which retracts every authorization
  // at once, so an outbound send for the Space just left must go with it.
  useEffect(() => images.reset, [spaceId, images]);

  useEffect(() => images.fetch.watchCache(), [images]);

  useEffect(() => watchGoneSessions(images.pull), [images]);

  const stateFor = useCallback(
    (hash: string) => images.fetch.stateFor(hash),
    // The sets it reads live in the fetch; `version` is how a change there shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [images, version, enabled, mode],
  );
  const { queueFromMessage, loadImage, probe } = images.fetch;
  return { queueFromMessage, loadImage, probe, stateFor };
}
