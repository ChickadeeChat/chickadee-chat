import { useEffect, useRef } from 'react';
import type { ChatImageMime, ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import type { FileLink } from '../webrtc/fileTransferLink';
import { useChatImageFetch, type ChatImageFetch, type ChatImageMode } from './useChatImageFetch';
import { useChatImageServe } from './useChatImageServe';
import type { FileLinkRegistry } from './linkRegistry';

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

/**
 * Reuses the file-transfer WebRTC machinery UNCHANGED as a silent pull, exactly
 * as the soundboard sync does; only the orchestration and the cache-backed IO
 * are new. Composes the two directions and owns the link registry plus the
 * dispatch, which belongs to neither: a fetch-signal resolves against links
 * either side opened, and a fetch-cancel can name one image of my own pending
 * request or a whole request being torn down.
 *
 * Its own message family rather than file-* or soundboard-fetch-*: each consumer
 * pattern-matches on exact type strings, and a chat image is neither a
 * user-facing transfer nor part of a soundboard manifest.
 */
export function useChatImages({
  peers,
  send,
  subscribe,
  iceServers,
  enabled,
  mode,
  roomId,
  ownImages,
}: ChatImagesArgs): ChatImageFetch {
  const linksRef = useRef<Map<string, FileLink>>(new Map());

  const closeLink = (id: string): void => {
    linksRef.current.get(id)?.close();
    linksRef.current.delete(id);
  };

  const links: FileLinkRegistry = { linksRef, closeLink };

  const fetch = useChatImageFetch({ links, peers, send, iceServers, mode, enabled });
  const serve = useChatImageServe({ links, send, iceServers, enabled, ownImages });

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const serveRef = useRef(serve);
  serveRef.current = serve;

  useEffect(() => {
    return subscribe((msg) => {
      if (!enabledRef.current || modeRef.current === 'off') return;
      if (msg.type === 'chat-image-fetch-request') {
        void serveRef.current.handleFetchRequest(msg);
        return;
      }
      if (msg.type === 'chat-image-fetch-signal') {
        // -signal always carries the DERIVED per-image id (see protocol.ts).
        const derivedId = msg.requestId;
        const existing = linksRef.current.get(derivedId);
        if (existing) {
          void existing.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
          return;
        }
        fetchRef.current.createLinkForSignal(derivedId, msg.from);
        void linksRef.current.get(derivedId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
        return;
      }
      if (msg.type === 'chat-image-fetch-cancel') {
        // Checked first, and against my OWN pending requests, so a SENDER
        // receiving a derived cancel still falls through to the link teardown.
        if (fetchRef.current.handleImageCancel(msg.requestId)) return;
        const prefix = `${msg.requestId}:`;
        for (const id of [...linksRef.current.keys()]) {
          if (id === msg.requestId || id.startsWith(prefix)) closeLink(id);
        }
        // Closing a send link doesn't fire its settle callback, so the sender
        // side has to be told directly or it holds those slots for the session.
        serveRef.current.releaseRequest(msg.requestId);
        fetchRef.current.settleWholeRequest(msg.requestId);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribe]);

  const teardown = (): void => {
    for (const link of linksRef.current.values()) link.close();
    linksRef.current.clear();
    fetchRef.current.reset();
    serveRef.current.reset();
  };

  // Off means off: close everything in flight, not just "stop starting". An
  // in-flight send would otherwise keep uploading an image the user just
  // stopped sharing by turning chat off.
  useEffect(() => {
    if (enabled && mode !== 'off') return;
    teardown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);

  // A room change empties the live buffer, which retracts every authorization at
  // once — so an outbound send for the room just left must go with it.
  useEffect(() => {
    return teardown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  return fetch;
}
