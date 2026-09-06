import { useEffect, useRef } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import type { FileLink } from '../webrtc/fileTransferLink';
import { useSoundboardFetch } from './useSoundboardFetch';
import { useSoundboardServe } from './useSoundboardServe';

export interface SoundboardSyncArgs {
  peers: Peer[];
  send: (message: ClientMessage) => void;
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  /** Custom clips specifically — sync is meaningless for presets (bundled, no sync needed), so this scopes the whole hook. */
  customEnabled: boolean;
  /**
   * Hashes of this device's OWN clips currently marked shared — the only thing
   * it will serve to a requester. Possessing a hash in the cache is NOT
   * authorization to hand it out: the cache also holds clips deactivated since
   * and clips synced from third parties, neither of which are this device's to
   * redistribute.
   */
  activeOwnHashes: ReadonlySet<string>;
}

/**
 * Reuses the file-transfer WebRTC machinery UNCHANGED as a silent pull instead
 * of a user-prompted push; only the orchestration here and the cache-backed IO
 * are new. Gated on `enabled` AND `customEnabled` — there is no separate
 * auto-sync toggle, since presets never need this hook at all.
 *
 * Composes the two directions and owns the link registry plus the dispatch,
 * which belongs to neither: a fetch-signal resolves against links either side
 * opened, and a fetch-cancel can name one clip of my own pending request or a
 * whole request being torn down.
 *
 * Fan-out is throttled on TWO axes: SOUNDBOARD_REQUEST_CONCURRENCY caps how many
 * DIFFERENT possessors are contacted at once, and each possessor independently
 * caps its own concurrent sends. Without the requester-side gate, a join where N
 * peers each have missing clips fires N requests in the same tick.
 */
export function useSoundboardSync({
  peers,
  send,
  subscribe,
  iceServers,
  enabled,
  customEnabled,
  activeOwnHashes,
}: SoundboardSyncArgs): void {
  const linksRef = useRef<Map<string, FileLink>>(new Map());

  const closeLink = (id: string): void => {
    linksRef.current.get(id)?.close();
    linksRef.current.delete(id);
  };

  const links = { linksRef, closeLink };

  const fetch = useSoundboardFetch({ links, peers, send, iceServers, enabled, customEnabled });
  const serve = useSoundboardServe({ links, send, iceServers, enabled, customEnabled, activeOwnHashes });

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const customEnabledRef = useRef(customEnabled);
  customEnabledRef.current = customEnabled;
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const serveRef = useRef(serve);
  serveRef.current = serve;

  useEffect(() => {
    return subscribe((msg) => {
      if (!enabledRef.current || !customEnabledRef.current) return;
      if (msg.type === 'soundboard-fetch-request') {
        void serveRef.current.handleFetchRequest(msg);
        return;
      }
      if (msg.type === 'soundboard-fetch-signal') {
        // -signal always carries the DERIVED per-clip id (see protocol.ts's doc comment).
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
      if (msg.type === 'soundboard-fetch-cancel') {
        // Checked first, and against my OWN pending requests, so a possessor
        // receiving a derived cancel still falls through to the link teardown.
        if (fetchRef.current.handleClipCancel(msg.requestId)) return;
        const prefix = `${msg.requestId}:`;
        for (const id of [...linksRef.current.keys()]) {
          if (id === msg.requestId || id.startsWith(prefix)) closeLink(id);
        }
        // Closing a send link doesn't fire its settle callback, so the possessor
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

  // Off means off: close everything in flight, not just "stop starting new
  // syncs". Covers BOTH flags — turning custom clips off has to tear down
  // in-flight outbound sends too, or a transfer that started a moment earlier
  // keeps uploading a clip the user just stopped sharing.
  useEffect(() => {
    if (enabled && customEnabled) return;
    teardown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, customEnabled]);

  useEffect(() => {
    return teardown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
