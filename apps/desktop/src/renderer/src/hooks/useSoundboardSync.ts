import { useEffect, useRef } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import type { FileLink } from '../webrtc/fileTransferLink';
import { useSoundboardFetch } from './useSoundboardFetch';
import { useSoundboardServe } from './useSoundboardServe';

export interface SoundboardSync {
  /**
   * Peer clip hashes this device is currently pulling. The panel pairs it with
   * what the cache already holds so a dim tile can say which of the two it is —
   * arriving, or not coming at all.
   */
  pendingHashes: ReadonlySet<string>;
}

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
 * opened, and a fetch-cancel tears down a request from either end.
 *
 * Every id here — the link registry's keys, `-signal`'s and `-cancel`'s
 * `requestId` — is a whole request, because a request IS one link. It used to be
 * one link per CLIP, which in a full room meant a possessor opening 7 x 25
 * connections to move ~21MB: the requesters each ask the one advertiser for
 * everything, so the per-clip cost multiplied by the room. Both concurrency caps
 * survive that change and now bound requests rather than clips.
 */
export function useSoundboardSync({
  peers,
  send,
  subscribe,
  iceServers,
  enabled,
  customEnabled,
  activeOwnHashes,
}: SoundboardSyncArgs): SoundboardSync {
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
        const { requestId } = msg;
        const existing = linksRef.current.get(requestId);
        if (existing) {
          void existing.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
          return;
        }
        fetchRef.current.createLinkForSignal(requestId, msg.from);
        void linksRef.current.get(requestId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
        return;
      }
      if (msg.type === 'soundboard-fetch-cancel') {
        closeLink(msg.requestId);
        // Closing a send link doesn't fire its settle callback, so the possessor
        // side has to be told directly or it holds that slot for the session.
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

  return { pendingHashes: fetch.pendingHashes };
}
