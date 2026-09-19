import { useEffect, useMemo, useRef, useState } from 'react';
import type { Peer } from '@chickadee/shared';
import { lazyIo } from '../lib/saveIo';
import { shouldAutoSyncFrom } from '../lib/soundboardTrust';
import type { Pull } from '../webrtc/pull';
import type { ReceiverIo } from '../webrtc/transferQueue';
import {
  FETCH_RETRY_DELAY_MS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  advertisedManifestKey,
  chargeSyncBudget,
  planMissingClipFetches,
  type PeerByteBudget,
} from '../webrtc/soundboardSyncPolicy';

export interface SoundboardFetchArgs {
  pull: Pull<'soundboard'>;
  peers: Peer[];
  enabled: boolean;
  customEnabled: boolean;
}

export interface SoundboardFetch {
  /**
   * Hashes queued or in flight right now. The panel pairs it with what the cache
   * already holds, which is what separates 'arriving' from 'not coming' — the
   * two states a dimmed tile used to report identically.
   */
  pendingHashes: ReadonlySet<string>;
  /** Forget what is queued or in flight (disable / unmount); the pull's own reset ends the requests. */
  reset: () => void;
}

const cacheIo = (hash: string): ReceiverIo => {
  const cache = window.chickadee.soundboard.cache;
  return lazyIo(() => cache.beginWrite(hash), {
    write: (chunk) => cache.writeChunk(hash, chunk),
    finish: () => cache.endWrite(hash),
    abort: () => cache.abortWrite(hash),
  });
};

/**
 * The requester side: plan what is missing, and write accepted bytes into the
 * local cache. Every clip of a request settles here once, through the pull's
 * payload or fail callback.
 */
export function useSoundboardFetch({ pull, peers, enabled, customEnabled }: SoundboardFetchArgs): SoundboardFetch {
  /** Hashes confirmed present in the local cache — own clips and completed fetches alike. */
  const cachedHashesRef = useRef<Set<string>>(new Set());
  /** Hashes already queued or in-flight this session — avoids re-planning them on every peers[] change. */
  const requestedHashesRef = useRef<Set<string>>(new Set());
  /** Bytes pulled from each peer in the current window — the SYNC_BYTE_BUDGET_PER_PEER ledger. */
  const budgetRef = useRef<Map<string, PeerByteBudget>>(new Map());
  /** Failed fetches per hash — at MAX_FETCH_ATTEMPTS the planner abandons it for the session. */
  const attemptsByHashRef = useRef<Map<string, number>>(new Map());
  /** Bumped to force the planning effect to re-run: the synced cache was cleared, or a dead request freed its hashes. */
  const [replanNonce, setReplanNonce] = useState(0);
  const replanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A render-visible copy of requestedHashesRef, republished wherever that set changes. */
  const [pendingHashes, setPendingHashes] = useState<ReadonlySet<string>>(new Set());
  const publishPending = (): void => setPendingHashes(new Set(requestedHashesRef.current));

  // Read by the planning timer instead of closing over `peers`, so the effect
  // can depend on the manifest signature alone (see advertisedKey below).
  const peersRef = useRef(peers);
  peersRef.current = peers;

  /**
   * Releasing a hash is not enough to get it fetched again: the planning effect
   * keys on the advertised manifest, which a failure does not change, so without
   * this a clip that timed out or errored stayed dim until the possessor next
   * edited their library or the app restarted. Debounced through one shared
   * timer, since a request dying takes its whole clip list down with it and
   * would otherwise schedule one re-plan per clip.
   */
  const scheduleReplan = (): void => {
    if (replanTimerRef.current) return;
    replanTimerRef.current = setTimeout(() => {
      replanTimerRef.current = null;
      setReplanNonce((n) => n + 1);
    }, FETCH_RETRY_DELAY_MS);
  };

  // Keyed on a VALUE signature of what peers advertise, NOT on the `peers`
  // array: applyPresenceUpdate rebuilds that on every presence message
  // (speaking-state fires on every VAD edge), and since this effect arms a
  // timer its own cleanup clears, identity-keying starves the planner in
  // exactly the busy room the feature is for. `peers` is read through a ref.
  const advertisedKey = useMemo(() => advertisedManifestKey(peers), [peers]);

  useEffect(() => {
    if (!enabled || !customEnabled) return;
    let cancelled = false;

    const timer = setTimeout(() => {
      void (async () => {
        const currentPeers = peersRef.current;
        const toCheck: string[] = [];
        const seen = new Set<string>();
        for (const peer of currentPeers) {
          for (const clip of peer.soundboardClips) {
            if (seen.has(clip.hash)) continue;
            seen.add(clip.hash);
            if (!cachedHashesRef.current.has(clip.hash) && !requestedHashesRef.current.has(clip.hash)) {
              toCheck.push(clip.hash);
            }
          }
        }
        if (toCheck.length === 0) return;

        const haveResults = await window.chickadee.soundboard.cache.hasMany(toCheck);
        if (cancelled) return;
        toCheck.forEach((h, i) => {
          if (haveResults[i]) cachedHashesRef.current.add(h);
        });

        const eligiblePeers = currentPeers.filter((p) => shouldAutoSyncFrom(p.userId, { soundboardCustomEnabled: customEnabled }));
        const exclude = new Set([...cachedHashesRef.current, ...requestedHashesRef.current]);
        const now = Date.now();
        const plan = planMissingClipFetches(eligiblePeers, exclude, {
          budget: budgetRef.current,
          attempts: attemptsByHashRef.current,
          now,
        });
        if (plan.length === 0) return;

        // Mark hashes requested as soon as they're QUEUED (not once actually
        // sent) so a later peers[] change never re-plans the same hash while
        // it's still waiting for a free concurrency slot. The byte budget and
        // the attempt count are charged here for the same reason — a queued
        // request has already committed to pulling those bytes.
        for (const { toPeerId, toUserId, clips } of plan) {
          let bytes = 0;
          for (const c of clips) {
            requestedHashesRef.current.add(c.hash);
            attemptsByHashRef.current.set(c.hash, (attemptsByHashRef.current.get(c.hash) ?? 0) + 1);
            bytes += c.sizeBytes;
          }
          chargeSyncBudget(budgetRef.current, toUserId, bytes, now);
          pull.request({
            to: toPeerId,
            body: { hashes: clips.map((c) => c.hash) },
            payloads: clips.map(({ hash, sizeBytes }) => ({ size: sizeBytes, io: cacheIo(hash) })),
            on: {
              payload: (index, ok) => {
                const { hash } = clips[index];
                if (ok) cachedHashesRef.current.add(hash);
                // A skipped clip is un-marked so another possessor can serve it,
                // and re-planned after a backoff up to MAX_FETCH_ATTEMPTS.
                requestedHashesRef.current.delete(hash);
                publishPending();
                if (!ok) scheduleReplan();
              },
              // What did land is already cached; the untried tail goes back on the plan.
              fail: (_failure, outstanding) => {
                for (const index of outstanding) requestedHashesRef.current.delete(clips[index].hash);
                publishPending();
                scheduleReplan();
              },
            },
          });
        }
        publishPending();
      })();
    }, SOUNDBOARD_SYNC_STARTUP_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [advertisedKey, enabled, customEnabled, replanNonce]);

  // The user cleared the synced cache from Settings. Both hash sets are pure
  // in-memory shortcuts around the cache.has() IPC, so they now claim clips
  // that no longer exist on disk — drop them and re-plan, or every cleared
  // clip stays dim in the panel until the app restarts.
  useEffect(() => {
    return window.chickadee.soundboard.storage.onCleared(() => {
      cachedHashesRef.current.clear();
      requestedHashesRef.current.clear();
      // Reset the budget and the attempt counts too: the user explicitly asked
      // for the synced cache to be emptied, and everything charged against them
      // is now gone, so holding either would silently stop legitimate clips
      // coming back — a clip abandoned earlier deserves a fresh three tries.
      budgetRef.current.clear();
      attemptsByHashRef.current.clear();
      publishPending();
      setReplanNonce((n) => n + 1);
    });
  }, []);

  const reset = (): void => {
    requestedHashesRef.current.clear();
    publishPending();
    if (replanTimerRef.current) clearTimeout(replanTimerRef.current);
    replanTimerRef.current = null;
  };

  return { pendingHashes, reset };
}
