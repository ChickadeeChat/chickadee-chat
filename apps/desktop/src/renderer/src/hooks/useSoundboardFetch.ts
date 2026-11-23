import { useEffect, useRef, useState } from 'react';
import { cacheWriteIo } from '../lib/saveIo';
import { readPresence } from '../lib/presence';
import { allowsDirectLink, onLinkVerdicts } from '../lib/spaceCipher';
import { usePresence } from './usePresence';
import type { ClipAvailability } from '../lib/soundboardSections';
import type { Pull } from '../webrtc/pull';
import type { ReceiverIo } from '../webrtc/transferQueue';
import {
  FETCH_RETRY_DELAY_MS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  advertisedManifestKey,
  chargeSyncBudget,
  nextBudgetLapse,
  planMissingClipFetches,
  type PeerByteBudget,
} from '../webrtc/soundboardSyncPolicy';

export interface SoundboardFetchArgs {
  pull: Pull<'soundboard'>;
  enabled: boolean;
  customEnabled: boolean;
}

/**
 * The fetch's answer per peer clip, which the panel subscribes to: App hosts the
 * sync, so state there would re-render the whole shell on every clip.
 */
export interface SoundboardAvailability {
  of: (hash: string) => ClipAvailability;
  subscribe: (listener: () => void) => () => void;
  /** Changes whenever any clip's answer does. */
  version: () => number;
}

export interface SoundboardFetch {
  availability: SoundboardAvailability;
  /** Forget what is queued or in flight (disable / unmount); the pull's own reset ends the requests. */
  reset: () => void;
}

const cacheIo = (hash: string): ReceiverIo => {
  const { cache } = window.chickadee.soundboard;
  return cacheWriteIo(cache, hash, () => cache.beginWrite(hash));
};

function createClipStore() {
  /** Confirmed present in the local cache: own clips and completed fetches alike. */
  const cached = new Set<string>();
  /** Queued or in flight this session, which no re-plan asks for again. */
  const requested = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  const availability: SoundboardAvailability = {
    of: (hash) => (cached.has(hash) ? 'ready' : requested.has(hash) ? 'syncing' : 'unavailable'),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
  return {
    cached,
    requested,
    availability,
    changed(): void {
      version += 1;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * The requester side: plan what is missing, write accepted bytes into the
 * local cache, and answer whether each peer clip is here. Every clip of a
 * request settles here once, through the pull's payload or fail callback.
 */
export function useSoundboardFetch({ pull, enabled, customEnabled }: SoundboardFetchArgs): SoundboardFetch {
  const [store] = useState(createClipStore);
  const { cached, requested, changed } = store;
  /** Bytes pulled from each peer in the current window: the SYNC_BYTE_BUDGET_PER_PEER ledger. */
  const budgetRef = useRef<Map<string, PeerByteBudget>>(new Map());
  /** Failed fetches per hash: at MAX_FETCH_ATTEMPTS the planner abandons it until the room advertises it afresh. */
  const attemptsByHashRef = useRef<Map<string, number>>(new Map());
  /** Every hash the room advertised when the planner last ran. */
  const advertisedRef = useRef<ReadonlySet<string>>(new Set());
  /** Bumped to force the planning effect to re-run: the synced cache was cleared, a dead request freed its hashes, or a skipped peer's budget window lapsed. */
  const [replanNonce, setReplanNonce] = useState(0);
  const replanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // Keyed on what peers advertise and nothing else: this effect arms a timer its
  // own cleanup clears, so a key that moved on every speaking edge would starve
  // the planner in exactly the busy room the feature is for. The timer reads the
  // latest roster itself.
  const advertisedKey = usePresence((s) => advertisedManifestKey(s.peers));

  useEffect(() => {
    if (!enabled || !customEnabled) return;
    let cancelled = false;

    const advertised = new Set(readPresence().peers.flatMap((p) => p.soundboardClips.map((c) => c.hash)));
    // A clip advertised afresh (switched back on, its owner back in the room) gets fresh tries: the cap is for a clip nobody can serve.
    for (const hash of advertised) if (!advertisedRef.current.has(hash)) attemptsByHashRef.current.delete(hash);
    advertisedRef.current = advertised;

    // Probed at once, so a clip already on disk lights as soon as it is
    // advertised; only the pull waits out the mesh's own negotiation.
    const toCheck = [...advertised].filter((hash) => !cached.has(hash) && !requested.has(hash));
    const probed =
      toCheck.length === 0
        ? Promise.resolve()
        : window.chickadee.soundboard.cache.hasMany(toCheck).then((have) => {
            if (cancelled) return;
            const found = toCheck.filter((_, i) => have[i]);
            for (const hash of found) cached.add(hash);
            if (found.length > 0) changed();
          });

    let lapseTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      void probed.then(() => {
        if (cancelled) return;
        // A peer the key gate refuses would spend each clip's attempts on refusals; its clips fall to the next owner, or wait for its verdict.
        const eligiblePeers = readPresence().peers.filter((p) => allowsDirectLink(p.id));
        const exclude = new Set([...cached, ...requested]);
        const now = Date.now();
        const plan = planMissingClipFetches(eligiblePeers, exclude, {
          budget: budgetRef.current,
          attempts: attemptsByHashRef.current,
          now,
        });
        const lapse = nextBudgetLapse(eligiblePeers, exclude, budgetRef.current, now);
        if (lapse !== null) lapseTimer = setTimeout(() => setReplanNonce((n) => n + 1), lapse - now);
        if (plan.length === 0) return;

        // Mark hashes requested as soon as they're QUEUED (not once actually
        // sent) so a later re-plan never asks for the same hash while
        // it's still waiting for a free concurrency slot. The byte budget and
        // the attempt count are charged here for the same reason: a queued
        // request has already committed to pulling those bytes.
        for (const { toPeerId, toUserId, clips } of plan) {
          let bytes = 0;
          for (const c of clips) {
            requested.add(c.hash);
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
                if (ok) cached.add(hash);
                // A skipped clip is un-marked so another possessor can serve it,
                // and re-planned after a backoff up to MAX_FETCH_ATTEMPTS.
                requested.delete(hash);
                changed();
                if (!ok) scheduleReplan();
              },
              // What did land is already cached; the untried tail goes back on the plan.
              fail: (failure, outstanding) => {
                // A refused link is the gate's answer, not the possessor failing: it costs no attempt.
                const refused = failure.kind === 'declined' && failure.reason === 'denied';
                for (const index of outstanding) {
                  const { hash } = clips[index];
                  requested.delete(hash);
                  const tries = attemptsByHashRef.current.get(hash) ?? 0;
                  if (refused && tries > 1) attemptsByHashRef.current.set(hash, tries - 1);
                  else if (refused) attemptsByHashRef.current.delete(hash);
                }
                changed();
                scheduleReplan();
              },
            },
          });
        }
        changed();
      });
    }, SOUNDBOARD_SYNC_STARTUP_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(lapseTimer);
    };
  }, [advertisedKey, enabled, customEnabled, replanNonce]);

  // A link verdict landing changes nothing the planning effect keys on.
  useEffect(() => onLinkVerdicts(() => setReplanNonce((n) => n + 1)), []);

  // The user cleared the synced cache from Settings. `cached` is a pure
  // in-memory shortcut around the cache probe, so it now claims clips that no
  // longer exist on disk: drop it and re-plan, or every cleared clip reads
  // ready and is never pulled again until the app restarts. `requested` stays:
  // a clip in flight lands after the Clear, and dropping it would ask for it twice.
  useEffect(() => {
    return window.chickadee.soundboard.storage.onCleared(() => {
      cached.clear();
      // Reset the budget and the attempt counts too: the user explicitly asked
      // for the synced cache to be emptied, and everything charged against them
      // is now gone, so holding either would silently stop legitimate clips
      // coming back: a clip abandoned earlier deserves a fresh three tries.
      budgetRef.current.clear();
      attemptsByHashRef.current.clear();
      changed();
      setReplanNonce((n) => n + 1);
    });
  }, []);

  const reset = (): void => {
    requested.clear();
    changed();
    if (replanTimerRef.current) clearTimeout(replanTimerRef.current);
    replanTimerRef.current = null;
  };

  return { availability: store.availability, reset };
}
