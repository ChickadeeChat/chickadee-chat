import { useEffect, useRef, useState } from 'react';
import type { NonMirrorMessage, ServerMessage } from '@chickadee/shared';
import { createPull, serveFromCache, watchGoneSessions } from '../webrtc/pull';
import {
  SOUNDBOARD_FETCH_CONCURRENCY,
  SOUNDBOARD_MAX_QUEUED_SERVES,
  SOUNDBOARD_REQUEST_CONCURRENCY,
  SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS,
} from '../webrtc/soundboardSyncPolicy';
import { allowsDirectLink } from '../lib/spaceCipher';
import { createSoundboardFetch, type SoundboardAvailability } from '../webrtc/soundboardFetch';

export interface SoundboardSync {
  /** Whether each peer clip is here, arriving, or neither; the panel subscribes. */
  availability: SoundboardAvailability;
}

export interface SoundboardSyncArgs {
  send: (message: NonMirrorMessage) => void;
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  /** Custom clips specifically: sync is meaningless for presets (bundled, no sync needed), so this scopes the whole hook. */
  customEnabled: boolean;
  /**
   * Hashes of this device's OWN clips currently marked shared: the only thing
   * it will serve to a requester. Possessing a hash in the cache is NOT
   * authorization to hand it out: the cache also holds clips deactivated since
   * and clips synced from third parties, neither of which are this device's to
   * redistribute.
   */
  activeOwnHashes: ReadonlySet<string>;
}

/**
 * Peers' custom clips, pulled silently over the `soundboard-fetch-*` family;
 * only the planning and the cache-backed IO are the soundboard's own. Gated on
 * `enabled` AND `customEnabled`: there is no separate auto-sync toggle, since
 * presets never need this hook at all.
 */
export function useSoundboardSync(args: SoundboardSyncArgs): SoundboardSync {
  const argsRef = useRef(args);
  argsRef.current = args;
  const [pull] = useState(() =>
    createPull({
      family: 'soundboard',
      send: (message) => argsRef.current.send(message),
      iceServers: () => argsRef.current.iceServers,
      idleTimeoutMs: SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS,
      requestConcurrency: SOUNDBOARD_REQUEST_CONCURRENCY,
      mayLink: allowsDirectLink,
      pools: { default: { concurrency: SOUNDBOARD_FETCH_CONCURRENCY, maxQueued: SOUNDBOARD_MAX_QUEUED_SERVES } },
      // Asked again at start: a clip deactivated while its request waited is
      // no longer this device's to hand out.
      onRequest: ({ hashes, from }) =>
        hashes.some((hash) => argsRef.current.activeOwnHashes.has(hash))
          ? {
              key: from,
              start: () => {
                const own = argsRef.current.activeOwnHashes;
                const cache = window.chickadee.soundboard.cache;
                return serveFromCache(hashes, {
                  owns: (hash) => own.has(hash),
                  has: (held) => cache.hasMany(held),
                  read: (hash) => cache.read(hash),
                });
              },
            }
          : { decline: 'unavailable' },
    }),
  );
  const [fetch] = useState(() => createSoundboardFetch(pull));
  const { subscribe, enabled, customEnabled } = args;

  useEffect(() => fetch.watchCache(), [fetch]);

  useEffect(
    () =>
      subscribe((msg) => {
        if (argsRef.current.enabled && argsRef.current.customEnabled) pull.handle(msg);
      }),
    [subscribe, pull],
  );

  useEffect(() => watchGoneSessions(pull), [pull]);

  const teardown = (): void => {
    pull.reset();
    fetch.setActive(false);
  };

  // Off means off: close everything in flight, not just "stop starting new
  // syncs". Covers BOTH flags: turning custom clips off has to tear down
  // in-flight outbound sends too, or a transfer that started a moment earlier
  // keeps uploading a clip the user just stopped sharing.
  useEffect(() => {
    if (enabled && customEnabled) {
      fetch.setActive(true);
      return;
    }
    teardown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, customEnabled]);

  useEffect(() => {
    return teardown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { availability: fetch.availability };
}
