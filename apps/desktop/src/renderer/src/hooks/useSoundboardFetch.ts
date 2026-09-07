import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientMessage, Peer } from '@chickadee/shared';
import { createReceiveLink } from '../webrtc/fileTransferLink';
import type { ReceiverIo } from '../webrtc/transferQueue';
import {
  FETCH_RETRY_DELAY_MS,
  SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  advertisedManifestKey,
  chargeSyncBudget,
  nextRequestsToStart,
  planMissingClipFetches,
  type PeerByteBudget,
  type PlannedFetch,
} from '../webrtc/soundboardSyncPolicy';
import { shouldAutoSyncFrom } from '../lib/soundboardTrust';
import type { FileLinkRegistry } from './linkRegistry';

interface PendingRequest {
  toPeerId: string;
  /** index-aligned with the hashes sent in the original soundboard-fetch-request. */
  clips: { hash: string; sizeBytes: number }[];
  /** Clips not yet settled (done/error/cancelled) — the request frees its requester-side concurrency slot once this hits 0. */
  remaining: number;
  /** Indices already counted, so a duplicate settle (a stale per-clip cancel racing that clip's completion) can't settle the whole request early. */
  settled: Set<number>;
  /** Idle watchdog: rearmed on every per-clip settlement, fires if the possessor goes quiet. See SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS. */
  idleTimer: ReturnType<typeof setTimeout>;
}

export interface SoundboardFetchArgs {
  links: FileLinkRegistry;
  peers: Peer[];
  send: (message: ClientMessage) => void;
  iceServers: RTCIceServer[];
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
  /** A request's first inbound signal creates its one receive link on demand. */
  createLinkForSignal: (requestId: string, fromPeerId: string) => void;
  /** The request is over — declined, errored, or timed out: settle it as one unit. */
  settleWholeRequest: (requestId: string) => void;
  /** Drop every pending request and re-plannable marker (disable / unmount). */
  reset: () => void;
}

/**
 * The requester side: plan what is missing, drain the queue up to the
 * concurrency cap, and write accepted bytes into the local cache.
 *
 * Settlement invariant: every hash in a fetch-request must produce exactly one
 * settlement here, or the request never frees its concurrency slot. One link
 * per request is what makes that nearly free — the link reports each payload as
 * it lands or is skipped, and any fatal settles the request as a unit. The idle
 * timeout remains the backstop for the one case no message covers: a possessor
 * that never opens a link at all, having left or never received the request.
 */
export function useSoundboardFetch(args: SoundboardFetchArgs): SoundboardFetch {
  const { links, peers, send, iceServers, enabled, customEnabled } = args;
  const { linksRef, closeLink } = links;

  /** Hashes confirmed present in the local cache — own clips and completed fetches alike. */
  const cachedHashesRef = useRef<Set<string>>(new Set());
  /** Hashes already queued or in-flight this session — avoids re-planning them on every peers[] change. */
  const requestedHashesRef = useRef<Set<string>>(new Set());
  /** My own outbound requests, keyed by the root requestId I generated. */
  const pendingRequestsRef = useRef<Map<string, PendingRequest>>(new Map());
  /** Planned-but-not-yet-started possessor requests, drained by startNextRequests as concurrency allows. */
  const queuedPlanRef = useRef<PlannedFetch[]>([]);
  /** Possessor ids with a currently in-flight (started, not yet fully settled) request. */
  const activeRequestPeersRef = useRef<Set<string>>(new Set());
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
  const sendRef = useRef(send);
  sendRef.current = send;
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;

  const startNextRequests = (): void => {
    const toStart = nextRequestsToStart(queuedPlanRef.current, activeRequestPeersRef.current);
    if (toStart.length === 0) return;
    queuedPlanRef.current = queuedPlanRef.current.filter((r) => !toStart.includes(r));
    for (const request of toStart) {
      activeRequestPeersRef.current.add(request.toPeerId);
      const requestId = crypto.randomUUID();
      pendingRequestsRef.current.set(requestId, {
        toPeerId: request.toPeerId,
        clips: request.clips,
        remaining: request.clips.length,
        settled: new Set(),
        idleTimer: armIdleTimer(requestId),
      });
      sendRef.current({
        type: 'soundboard-fetch-request',
        to: request.toPeerId,
        requestId,
        hashes: request.clips.map((c) => c.hash),
      });
    }
  };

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

  /** Abandon a request the possessor has gone quiet on, so its concurrency slot can't be held for the session. */
  const armIdleTimer = (rootRequestId: string): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      closeLink(rootRequestId);
      releaseRequestedHashes(rootRequestId);
      settleRequest(rootRequestId);
      scheduleReplan();
    }, SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS);

  /**
   * Without this, a request that dies as a UNIT leaves its hashes permanently
   * claimed for the session and those clips stay dim forever.
   */
  const releaseRequestedHashes = (rootRequestId: string): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending) return;
    // Only what hasn't landed: a completed clip belongs to cachedHashesRef now,
    // and its own onDone already cleared it from requestedHashesRef.
    for (const clip of pending.clips) {
      if (!cachedHashesRef.current.has(clip.hash)) requestedHashesRef.current.delete(clip.hash);
    }
    publishPending();
  };

  /** A whole outbound request has settled (done, errored, or the possessor cancelled it) — free its concurrency slot and drain more. */
  const settleRequest = (rootRequestId: string): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending) return;
    clearTimeout(pending.idleTimer);
    pendingRequestsRef.current.delete(rootRequestId);
    activeRequestPeersRef.current.delete(pending.toPeerId);
    startNextRequests();
  };

  /**
   * One clip within an outbound request settled; once every clip has, the whole
   * request settles. Idempotent per index — the possessor's per-clip cancel and
   * that clip's own link callback are independent messages, so both can land.
   */
  const settleRequestClip = (rootRequestId: string, index: number): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending || pending.settled.has(index)) return;
    pending.settled.add(index);
    pending.remaining -= 1;
    if (pending.remaining <= 0) {
      settleRequest(rootRequestId);
      return;
    }
    // Progress, so the possessor is alive — restart the idle watchdog rather
    // than letting one slow request time out mid-flight.
    clearTimeout(pending.idleTimer);
    pending.idleTimer = armIdleTimer(rootRequestId);
  };

  /** Drop every in-flight request and its watchdog (feature switched off, or unmount). */
  const clearPendingRequests = (): void => {
    for (const pending of pendingRequestsRef.current.values()) clearTimeout(pending.idleTimer);
    pendingRequestsRef.current.clear();
  };

  // Requester side. Keyed on a VALUE signature of what peers advertise, NOT on
  // the `peers` array: applyPresenceUpdate rebuilds that on every presence
  // message (speaking-state fires on every VAD edge), and since this effect arms
  // a timer its own cleanup clears, identity-keying starves the planner in
  // exactly the busy room the feature is for. `peers` is read through a ref.
  const advertisedKey = useMemo(() => advertisedManifestKey(peers), [peers]);

  useEffect(() => {
    if (!enabled || !customEnabled || !window.chickadee) return;
    const bridge = window.chickadee;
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

        const haveResults = await bridge.soundboard.cache.hasMany(toCheck);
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
        for (const request of plan) {
          let bytes = 0;
          for (const c of request.clips) {
            requestedHashesRef.current.add(c.hash);
            attemptsByHashRef.current.set(c.hash, (attemptsByHashRef.current.get(c.hash) ?? 0) + 1);
            bytes += c.sizeBytes;
          }
          chargeSyncBudget(budgetRef.current, request.toUserId, bytes, now);
        }
        publishPending();
        queuedPlanRef.current = [...queuedPlanRef.current, ...plan];
        startNextRequests();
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
    return window.chickadee?.soundboard.storage.onCleared(() => {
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

  /** One link per REQUEST: its payloads are the request's clips, in the order the hashes were sent. */
  const createFetchReceiveLink = (rootRequestId: string, pending: PendingRequest, fromPeerId: string): void => {
    if (linksRef.current.has(rootRequestId) || !window.chickadee) return;
    const bridge = window.chickadee;
    const payloads = pending.clips.map(({ hash, sizeBytes }) => {
      let opened = false;
      const ensureStream = async (): Promise<void> => {
        if (opened) return;
        const ok = await bridge.soundboard.cache.beginWrite(hash);
        if (!ok) throw new Error('cache write rejected');
        opened = true;
      };
      const io: ReceiverIo = {
        write: async (chunk) => {
          await ensureStream();
          return bridge.soundboard.cache.writeChunk(hash, chunk);
        },
        finish: async () => {
          await ensureStream();
          await bridge.soundboard.cache.endWrite(hash);
        },
        abort: () => (opened ? bridge.soundboard.cache.abortWrite(hash) : Promise.resolve()),
      };
      return { size: sizeBytes, io };
    });
    const link = createReceiveLink({
      transferId: rootRequestId,
      payloads,
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'soundboard-fetch-signal', to: fromPeerId, requestId: rootRequestId, ...payload }),
      cb: {
        onProgress: () => {},
        onPayload: (index, ok) => {
          const clip = pending.clips[index];
          if (!clip) return;
          if (ok) cachedHashesRef.current.add(clip.hash);
          // A skipped clip is un-marked so another possessor can serve it, and
          // re-planned after a backoff up to MAX_FETCH_ATTEMPTS — nothing else
          // would ever ask again, since the planner keys on the advertised
          // manifest and a failure changes nobody's manifest.
          requestedHashesRef.current.delete(clip.hash);
          publishPending();
          settleRequestClip(rootRequestId, index);
          if (!ok) scheduleReplan();
        },
        // Every payload has already settled through onPayload by now.
        onDone: () => closeLink(rootRequestId),
        // Neither says how far the link got, so the whole request settles: the
        // clips that did land are in cachedHashesRef and releaseRequestedHashes
        // skips them, and the untried tail goes back on the plan.
        onError: () => {
          closeLink(rootRequestId);
          settleWholeRequest(rootRequestId);
        },
        onPeerCancel: () => {
          closeLink(rootRequestId);
          settleWholeRequest(rootRequestId);
        },
      },
    });
    linksRef.current.set(rootRequestId, link);
  };

  const createLinkForSignal = (requestId: string, fromPeerId: string): void => {
    const pending = pendingRequestsRef.current.get(requestId);
    if (!pending) return;
    createFetchReceiveLink(requestId, pending, fromPeerId);
  };

  const settleWholeRequest = (requestId: string): void => {
    releaseRequestedHashes(requestId);
    settleRequest(requestId);
    scheduleReplan();
  };

  const reset = (): void => {
    clearPendingRequests();
    requestedHashesRef.current.clear();
    publishPending();
    queuedPlanRef.current = [];
    activeRequestPeersRef.current.clear();
    if (replanTimerRef.current) clearTimeout(replanTimerRef.current);
    replanTimerRef.current = null;
  };

  return { pendingHashes, createLinkForSignal, settleWholeRequest, reset };
}
