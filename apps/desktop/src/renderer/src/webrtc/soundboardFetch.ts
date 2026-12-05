import { cacheWriteIo } from '../lib/saveIo';
import { readPresence, subscribePresence } from '../lib/presence';
import { allowsDirectLink, onLinkVerdicts } from '../lib/spaceCipher';
import type { ClipAvailability } from '../lib/soundboardSections';
import type { Pull } from './pull';
import type { ReceiverIo } from './transferQueue';
import {
  FETCH_RETRY_DELAY_MS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  advertisedManifestKey,
  chargeSyncBudget,
  nextBudgetLapse,
  planMissingClipFetches,
  type PeerByteBudget,
} from './soundboardSyncPolicy';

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
  /** On while `soundboardEnabled` and `soundboardCustomEnabled` both are. */
  setActive: (on: boolean) => void;
  /** Follows Clear synced sounds while the sync is mounted, on or off; returns the unsubscribe. */
  watchCache: () => () => void;
}

const cacheIo = (hash: string): ReceiverIo => {
  const { cache } = window.chickadee.soundboard;
  return cacheWriteIo(cache, hash, () => cache.beginWrite(hash));
};

/**
 * The requester side: plan what is missing, write accepted bytes into the
 * local cache, and answer whether each peer clip is here. Every clip of a
 * request settles here once, through the pull's payload or fail callback.
 */
export function createSoundboardFetch(pull: Pull<'soundboard'>): SoundboardFetch {
  /** Confirmed present in the local cache: own clips and completed fetches alike. */
  const cached = new Set<string>();
  /** Queued or in flight this session, which no re-plan asks for again. */
  const requested = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = (): void => {
    version += 1;
    for (const listener of listeners) listener();
  };
  const availability: SoundboardAvailability = {
    of: (hash) => (cached.has(hash) ? 'ready' : requested.has(hash) ? 'syncing' : 'unavailable'),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };

  /** Bytes pulled from each peer in the current window: the SYNC_BYTE_BUDGET_PER_PEER ledger. */
  const budget = new Map<string, PeerByteBudget>();
  /** Failed fetches per hash: at MAX_FETCH_ATTEMPTS the planner abandons it until the room advertises it afresh. */
  const attempts = new Map<string, number>();
  /** Every hash the room advertised at the last refresh; kept across off and on. */
  let advertised: ReadonlySet<string> = new Set();
  let lastKey: string | null = null;
  let active = false;
  let planTimer: ReturnType<typeof setTimeout> | null = null;
  /** Deadline of the pending plan, Date.now() ms. */
  let planAt: number | null = null;
  /** Hashes in an in-flight cache probe. */
  const probing = new Set<string>();
  /** Resolves once every probe in flight has. */
  let settled: Promise<void> = Promise.resolve();
  /** Bumped by a Clear or a switch-off, so a probe that started before it is dropped. */
  let generation = 0;
  let offPresence: (() => void) | null = null;
  let offVerdicts: (() => void) | null = null;

  const schedule = (delayMs: number): void => {
    if (!active) return;
    const at = Date.now() + delayMs;
    // Never later: presence changes on every speaking edge, so a restarted delay would starve a busy room.
    if (planAt !== null && planAt <= at) return;
    if (planTimer) clearTimeout(planTimer);
    planAt = at;
    planTimer = setTimeout(runPlan, delayMs);
  };

  // Probed at once, so a clip already on disk lights as soon as it is
  // advertised; only the pull waits out the mesh's own negotiation.
  const probeUnknown = (): void => {
    const toCheck = [...advertised].filter((hash) => !cached.has(hash) && !requested.has(hash) && !probing.has(hash));
    if (toCheck.length === 0) return;
    for (const hash of toCheck) probing.add(hash);
    const gen = generation;
    const p = window.chickadee.soundboard.cache.hasMany(toCheck).then(
      (have) => {
        if (gen !== generation) return;
        for (const hash of toCheck) probing.delete(hash);
        const found = toCheck.filter((_, i) => have[i]);
        for (const hash of found) cached.add(hash);
        if (found.length > 0) changed();
      },
      () => {
        if (gen !== generation) return;
        for (const hash of toCheck) probing.delete(hash);
      },
    );
    settled = Promise.all([settled, p]).then(() => undefined);
  };

  const refresh = (): void => {
    const next = new Set(readPresence().peers.flatMap((p) => p.soundboardClips.map((c) => c.hash)));
    // A clip advertised afresh (switched back on, its owner back in the room) gets fresh tries: the cap is for a clip nobody can serve.
    for (const hash of next) if (!advertised.has(hash)) attempts.delete(hash);
    advertised = next;
    probeUnknown();
    schedule(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
  };

  function runPlan(): void {
    planTimer = null;
    planAt = null;
    const gen = generation;
    void settled.then(() => {
      if (!active || gen !== generation) return;
      // A peer the key gate refuses would spend each clip's attempts on refusals; its clips fall to the next owner, or wait for its verdict.
      const eligiblePeers = readPresence().peers.filter((p) => allowsDirectLink(p.id));
      // A probe started after this plan's timer fired is not awaited here; the plan its own refresh scheduled waits for it.
      const exclude = new Set([...cached, ...requested, ...probing]);
      const now = Date.now();
      const plan = planMissingClipFetches(eligiblePeers, exclude, { budget, attempts, now });
      const lapse = nextBudgetLapse(eligiblePeers, exclude, budget, now);
      if (lapse !== null) schedule(lapse - now);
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
          attempts.set(c.hash, (attempts.get(c.hash) ?? 0) + 1);
          bytes += c.sizeBytes;
        }
        chargeSyncBudget(budget, toUserId, bytes, now);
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
              if (!ok) schedule(FETCH_RETRY_DELAY_MS);
            },
            // What did land is already cached; the untried tail goes back on the plan.
            fail: (failure, outstanding) => {
              // A refused link is the gate's answer, not the possessor failing: it costs no attempt.
              const refused = failure.kind === 'declined' && failure.reason === 'denied';
              for (const index of outstanding) {
                const { hash } = clips[index];
                requested.delete(hash);
                const tries = attempts.get(hash) ?? 0;
                if (refused && tries > 1) attempts.set(hash, tries - 1);
                else if (refused) attempts.delete(hash);
              }
              changed();
              schedule(FETCH_RETRY_DELAY_MS);
            },
          },
        });
      }
      changed();
    });
  }

  // Fires on every presence write (every VAD edge), so nothing happens before the key comparison.
  const onPresence = (): void => {
    const key = advertisedManifestKey(readPresence().peers);
    if (key === lastKey) return;
    lastKey = key;
    refresh();
  };

  return {
    availability,
    setActive(on) {
      if (on === active) return;
      if (on) {
        active = true;
        lastKey = advertisedManifestKey(readPresence().peers);
        offPresence = subscribePresence(onPresence);
        offVerdicts = onLinkVerdicts(() => schedule(SOUNDBOARD_SYNC_STARTUP_DELAY_MS));
        refresh();
        return;
      }
      active = false;
      offPresence?.();
      offVerdicts?.();
      offPresence = offVerdicts = null;
      if (planTimer) clearTimeout(planTimer);
      planTimer = planAt = null;
      generation += 1;
      probing.clear();
      // The pull's reset ends requests without calling their callbacks, so what they held is forgotten here.
      requested.clear();
      changed();
    },
    // The user cleared the synced cache from Settings. `cached` is a pure
    // in-memory shortcut around the cache probe, so it now claims clips that no
    // longer exist on disk: drop it and re-plan, or every cleared clip reads
    // ready and is never pulled again until the app restarts. `requested` stays:
    // a clip in flight lands after the Clear, and dropping it would ask for it twice.
    watchCache: () =>
      window.chickadee.soundboard.storage.onCleared(() => {
        cached.clear();
        // The budget and the attempt counts go too: the user explicitly asked for the
        // synced cache to be emptied, so holding either would silently stop legitimate
        // clips coming back: a clip abandoned earlier deserves a fresh three tries.
        budget.clear();
        attempts.clear();
        probing.clear();
        generation += 1;
        changed();
        if (active) {
          probeUnknown();
          schedule(SOUNDBOARD_SYNC_STARTUP_DELAY_MS);
        }
      }),
  };
}
