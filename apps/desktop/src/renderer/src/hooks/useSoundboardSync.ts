import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import { MAX_SOUNDBOARD_FETCH_HASHES } from '@chickadee/shared';
import { createReceiveLink, createSendLink, type FileLink } from '../webrtc/fileTransferLink';
import { makeBatchFileId, parseBatchFileId } from '../webrtc/fileTransferPolicy';
import type { ReceiverIo } from '../webrtc/transferQueue';
import {
  SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS,
  SOUNDBOARD_SYNC_STARTUP_DELAY_MS,
  advertisedManifestKey,
  canStartFetch,
  nextRequestsToStart,
  planMissingClipFetches,
  type PlannedFetch,
} from '../webrtc/soundboardSyncPolicy';
import { shouldAutoSyncFrom } from '../lib/soundboardTrust';

export interface SoundboardSyncArgs {
  peers: Peer[];
  send: (message: ClientMessage) => void;
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  iceServers: RTCIceServer[];
  enabled: boolean;
  /** Custom clips specifically — sync is meaningless for presets (bundled, no sync needed), so this scopes the whole hook. */
  customEnabled: boolean;
  /**
   * Hashes of this device's OWN clips in a currently-shared category — the
   * only thing it will serve to a requester. Possessing a hash in the cache is
   * NOT authorization to hand it out: the cache also holds clips retracted
   * since (Inactive categories) and clips synced from third parties, neither of
   * which are this device's to redistribute.
   */
  activeOwnHashes: ReadonlySet<string>;
}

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

/**
 * Silent background P2P sync for custom soundboard clips: diffs room peers'
 * advertised manifests against the local cache, requests what's missing, and
 * — symmetrically — serves whatever a peer requests that this device
 * actually has. Reuses the file-transfer WebRTC machinery UNCHANGED
 * (createSendLink/createReceiveLink/createReceiveQueue via ReceiverIo) as a
 * silent pull instead of a user-prompted push; only the orchestration here
 * and the cache-backed IO are new. No UI surface — SoundboardPopover checks
 * cache.has() itself for the "syncing…" tile state. Gated on `enabled`
 * (master) AND `customEnabled` — there's no separate auto-sync toggle;
 * syncing is unconditional whenever custom clips are on (presets never need
 * this hook at all, since they're bundled).
 *
 * Requester-side fan-out is throttled on TWO axes: SOUNDBOARD_REQUEST_CONCURRENCY
 * caps how many DIFFERENT possessors are contacted at once (queuedPlanRef /
 * activeRequestPeersRef / startNextRequests below), and each possessor
 * independently caps its own concurrent sends via SOUNDBOARD_FETCH_CONCURRENCY
 * (handleFetchRequest's startNext). Without the requester-side gate, a join
 * where N peers each have missing clips fires N simultaneous
 * soundboard-fetch-requests in the same tick — see soundboardSyncPolicy.ts's
 * doc comment for the concrete worst case this prevents. A short startup
 * delay (SOUNDBOARD_SYNC_STARTUP_DELAY_MS) also lets the voice/video mesh's
 * own initial SDP/ICE flurry mostly clear before this hook adds its own
 * signaling traffic on top.
 *
 * **Settlement invariant: every hash in a fetch-request must produce exactly
 * one requester-side settlement.** The requester frees a possessor's
 * concurrency slot by counting per-clip callbacks down to zero, and those
 * callbacks come from receive links that are only created on a clip's first
 * inbound signal — so a possessor that quietly declines to send one leaves the
 * count stuck forever and burns one of two slots for the whole session. Hence
 * `cancelServedClip` on every possessor-side path that skips a clip, and
 * SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS as the backstop for the cases no message
 * can cover (possessor left, request relayed to nobody).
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
  /** Distinct clips requested from each peer this session — the MAX_SYNC_FETCHES_PER_PEER budget. */
  const fetchedByPeerRef = useRef<Map<string, number>>(new Map());
  /** Bumped when main reports the synced cache was cleared, to force the planning effect to re-run against the now-empty cache. */
  const [resyncNonce, setResyncNonce] = useState(0);

  // Read by the planning timer instead of closing over `peers`, so the effect
  // can depend on the manifest signature alone (see advertisedKey below).
  const peersRef = useRef(peers);
  peersRef.current = peers;
  const sendRef = useRef(send);
  sendRef.current = send;
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const customEnabledRef = useRef(customEnabled);
  customEnabledRef.current = customEnabled;
  // A ref, not an effect dependency: this only gates the POSSESSOR side, so a
  // change to the local library must never re-run the requester's planning effect.
  const activeOwnHashesRef = useRef(activeOwnHashes);
  activeOwnHashesRef.current = activeOwnHashes;

  const closeLink = (id: string): void => {
    linksRef.current.get(id)?.close();
    linksRef.current.delete(id);
  };

  // --- Requester-side queue draining: start queued possessor requests up to the concurrency cap ---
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

  /** Abandon a request the possessor has gone quiet on, so its concurrency slot can't be held for the session. */
  const armIdleTimer = (rootRequestId: string): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      const prefix = `${rootRequestId}:`;
      for (const id of [...linksRef.current.keys()]) {
        if (id.startsWith(prefix)) closeLink(id);
      }
      releaseRequestedHashes(rootRequestId);
      settleRequest(rootRequestId);
    }, SOUNDBOARD_REQUEST_IDLE_TIMEOUT_MS);

  /**
   * Un-mark a request's still-unfetched hashes, so a later peers[] change can
   * retry them (possibly from a different possessor) — the same courtesy the
   * per-clip onError/onPeerCancel paths already extend. Without it, a request
   * that dies as a UNIT leaves its hashes permanently claimed for the session
   * and those clips stay dim forever.
   */
  const releaseRequestedHashes = (rootRequestId: string): void => {
    const pending = pendingRequestsRef.current.get(rootRequestId);
    if (!pending) return;
    // Only what hasn't landed: a completed clip belongs to cachedHashesRef now,
    // and its own onDone already cleared it from requestedHashesRef.
    for (const clip of pending.clips) {
      if (!cachedHashesRef.current.has(clip.hash)) requestedHashesRef.current.delete(clip.hash);
    }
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

  // --- Requester side: diff peers against the cache, queue what's missing ---
  //
  // Keyed on a VALUE signature of what peers advertise, NOT on the `peers`
  // array itself: applyPresenceUpdate rebuilds that array on every presence
  // message (speaking-state fires on every VAD edge), and since this effect
  // arms a timer that its own cleanup clears, identity-keying starves the
  // planner in exactly the busy room the feature is for. See
  // advertisedManifestKey's doc comment. `peers` itself is read through a ref
  // so the timer callback always sees the freshest roster.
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
        const plan = planMissingClipFetches(eligiblePeers, exclude, MAX_SOUNDBOARD_FETCH_HASHES, fetchedByPeerRef.current);
        if (plan.length === 0) return;

        // Mark hashes requested as soon as they're QUEUED (not once actually
        // sent) so a later peers[] change never re-plans the same hash while
        // it's still waiting for a free concurrency slot. The per-peer budget
        // is charged here for the same reason — a queued request has already
        // committed to pulling those bytes.
        for (const request of plan) {
          for (const c of request.clips) requestedHashesRef.current.add(c.hash);
          fetchedByPeerRef.current.set(
            request.toUserId,
            (fetchedByPeerRef.current.get(request.toUserId) ?? 0) + request.clips.length,
          );
        }
        queuedPlanRef.current = [...queuedPlanRef.current, ...plan];
        startNextRequests();
      })();
    }, SOUNDBOARD_SYNC_STARTUP_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [advertisedKey, enabled, customEnabled, resyncNonce]);

  // The user cleared the synced cache from Settings. Both hash sets are pure
  // in-memory shortcuts around the cache.has() IPC, so they now claim clips
  // that no longer exist on disk — drop them and re-plan, or every cleared
  // clip stays dim in the popover until the app restarts.
  useEffect(() => {
    return window.chickadee?.soundboard.storage.onCleared(() => {
      cachedHashesRef.current.clear();
      requestedHashesRef.current.clear();
      // Reset the per-peer budget too: the user explicitly asked for the synced
      // cache to be emptied, and everything charged against it is now gone, so
      // holding old counts would silently stop legitimate clips coming back.
      fetchedByPeerRef.current.clear();
      setResyncNonce((n) => n + 1);
    });
  }, []);

  // --- Receiver side: lazily create a receive link for one planned clip ---
  const createFetchReceiveLink = (rootRequestId: string, index: number, hash: string, sizeBytes: number, fromPeerId: string): void => {
    const derivedId = makeBatchFileId(rootRequestId, index);
    if (linksRef.current.has(derivedId) || !window.chickadee) return;
    const bridge = window.chickadee;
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
    const link = createReceiveLink({
      transferId: derivedId,
      size: sizeBytes,
      io,
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'soundboard-fetch-signal', to: fromPeerId, requestId: derivedId, ...payload }),
      cb: {
        onProgress: () => {},
        onDone: () => {
          cachedHashesRef.current.add(hash);
          requestedHashesRef.current.delete(hash);
          closeLink(derivedId);
          settleRequestClip(rootRequestId, index);
        },
        // A fetch that fails or gets cancelled isn't retried automatically —
        // fire-and-forget, same delivery posture as chat/reactions — but it's
        // un-marked as "requested" so a later peers[] change can retry it
        // (possibly from a different possessor).
        onError: () => {
          requestedHashesRef.current.delete(hash);
          closeLink(derivedId);
          settleRequestClip(rootRequestId, index);
        },
        onPeerCancel: () => {
          requestedHashesRef.current.delete(hash);
          closeLink(derivedId);
          settleRequestClip(rootRequestId, index);
        },
      },
    });
    linksRef.current.set(derivedId, link);
  };

  // --- Possessor side: serve whatever of a fetch-request this device is actually SHARING ---
  //
  // Two gates, in this order, before the cache is even consulted:
  //   1. customEnabled — turning custom clips off must stop serving them, not
  //      merely stop advertising them (a peer holding a stale manifest would
  //      otherwise keep pulling successfully).
  //   2. activeOwnHashes — cache possession is not authorization; see the prop's
  //      doc comment. This is also what stops the request doubling as an
  //      existence oracle for clips this device isn't advertising: a hash that
  //      fails the filter is indistinguishable from one this device never had.
  const handleFetchRequest = async (msg: Extract<ServerMessage, { type: 'soundboard-fetch-request' }>): Promise<void> => {
    if (!enabledRef.current || !customEnabledRef.current || !window.chickadee) return;
    const bridge = window.chickadee;
    const shareable = msg.hashes.map((hash) => (activeOwnHashesRef.current.has(hash) ? hash : null));
    // Probe only the shareable hashes in one batch, then scatter the answers
    // back onto their ORIGINAL positions. `servable.index` below is an index
    // into msg.hashes and becomes the derived per-clip transfer id, so any
    // misalignment here would serve one clip's bytes under another's id.
    const probeAt = shareable.flatMap((hash, index) => (hash === null ? [] : [index]));
    const probed = await bridge.soundboard.cache.hasMany(probeAt.map((index) => shareable[index] as string));
    const haveResults = msg.hashes.map(() => false);
    probeAt.forEach((originalIndex, i) => {
      haveResults[originalIndex] = probed[i] ?? false;
    });
    const servable = msg.hashes
      .map((hash, index) => (haveResults[index] ? { hash, index } : null))
      .filter((v): v is { hash: string; index: number } => v !== null);

    if (servable.length === 0) {
      // Nothing to send at all — one root-id cancel settles the whole request.
      sendRef.current({ type: 'soundboard-fetch-cancel', to: msg.from, requestId: msg.requestId, reason: 'unavailable' });
      return;
    }

    // PARTIAL servability has to be reported too, per clip. The requester
    // settles a request by counting per-clip callbacks, and those only exist
    // once a receive link does — which happens on the first inbound signal for
    // that clip. Say nothing about a hash we're not sending and the requester
    // waits on a link that will never be created, holding one of its two
    // concurrency slots for the rest of the session. Derived ids, so each
    // cancels exactly one clip rather than the whole request.
    for (const index of msg.hashes.keys()) {
      if (haveResults[index]) continue;
      cancelServedClip(msg.requestId, index, msg.from);
    }

    let cursor = 0;
    let activeCount = 0;
    const startNext = (): void => {
      while (canStartFetch(activeCount) && cursor < servable.length) {
        const { hash, index } = servable[cursor];
        cursor += 1;
        activeCount += 1;
        void startSendLink(msg.requestId, index, hash, msg.from, () => {
          activeCount -= 1;
          startNext();
        });
      }
    };
    startNext();
  };

  /**
   * Tell the requester this ONE clip isn't coming, using its derived id. Every
   * possessor-side path that declines to open a send link must call this, or
   * the requester's per-clip callback never fires (see handleFetchRequest).
   */
  const cancelServedClip = (rootRequestId: string, index: number, toPeerId: string): void => {
    sendRef.current({
      type: 'soundboard-fetch-cancel',
      to: toPeerId,
      requestId: makeBatchFileId(rootRequestId, index),
      reason: 'unavailable',
    });
  };

  const startSendLink = async (
    rootRequestId: string,
    index: number,
    hash: string,
    toPeerId: string,
    onSettled: () => void,
  ): Promise<void> => {
    const derivedId = makeBatchFileId(rootRequestId, index);
    if (linksRef.current.has(derivedId) || !window.chickadee) {
      cancelServedClip(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    const bytes = await window.chickadee.soundboard.cache.read(hash);
    if (!bytes) {
      // Vanished between has() and read() (e.g. the user just deleted it, or the
      // cache sweep evicted it). Silent to the USER, but never silent to the
      // requester — it's counting on one callback per requested clip.
      cancelServedClip(rootRequestId, index, toPeerId);
      onSettled();
      return;
    }
    // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
    const file = new File([bytes as Uint8Array<ArrayBuffer>], hash);
    let settled = false;
    const settleOnce = (): void => {
      if (settled) return;
      settled = true;
      closeLink(derivedId);
      onSettled();
    };
    const link = createSendLink({
      transferId: derivedId,
      file,
      iceServers: iceServersRef.current,
      sendSignal: (payload) =>
        sendRef.current({ type: 'soundboard-fetch-signal', to: toPeerId, requestId: derivedId, ...payload }),
      cb: { onProgress: () => {}, onDone: settleOnce, onError: settleOnce, onPeerCancel: settleOnce },
    });
    linksRef.current.set(derivedId, link);
  };

  const handleFetchSignal = (msg: Extract<ServerMessage, { type: 'soundboard-fetch-signal' }>): void => {
    // -signal always carries the DERIVED per-clip id (see protocol.ts's doc comment).
    const derivedId = msg.requestId;
    const existing = linksRef.current.get(derivedId);
    if (existing) {
      void existing.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
      return;
    }
    const parsed = parseBatchFileId(derivedId);
    if (!parsed) return;
    const pending = pendingRequestsRef.current.get(parsed.batchId);
    const clip = pending?.clips[parsed.index];
    if (!clip) return;
    createFetchReceiveLink(parsed.batchId, parsed.index, clip.hash, clip.sizeBytes, msg.from);
    linksRef.current.get(derivedId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
  };

  const handleFetchCancel = (msg: Extract<ServerMessage, { type: 'soundboard-fetch-cancel' }>): void => {
    // A DERIVED id cancels one clip of a request that's otherwise still live
    // (the possessor can serve some of what was asked for, but not this one).
    // Checked first, and against my OWN pending requests, so a possessor
    // receiving a derived cancel still falls through to the link teardown below.
    const derived = parseBatchFileId(msg.requestId);
    const pending = derived ? pendingRequestsRef.current.get(derived.batchId) : undefined;
    if (derived && pending) {
      closeLink(msg.requestId);
      const clip = pending.clips[derived.index];
      // Un-marked so a later peers[] change can retry it from someone else.
      if (clip) requestedHashesRef.current.delete(clip.hash);
      settleRequestClip(derived.batchId, derived.index);
      return;
    }

    const prefix = `${msg.requestId}:`;
    for (const id of [...linksRef.current.keys()]) {
      if (id === msg.requestId || id.startsWith(prefix)) closeLink(id);
    }
    // The whole outbound request was declined (or is being torn down) — settle
    // it as one unit rather than waiting for per-clip callbacks that will never fire.
    releaseRequestedHashes(msg.requestId);
    settleRequest(msg.requestId);
  };

  useEffect(() => {
    return subscribe((msg) => {
      if (!enabledRef.current || !customEnabledRef.current) return;
      if (msg.type === 'soundboard-fetch-request') void handleFetchRequest(msg);
      else if (msg.type === 'soundboard-fetch-signal') handleFetchSignal(msg);
      else if (msg.type === 'soundboard-fetch-cancel') handleFetchCancel(msg);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribe]);

  // Off means off: close everything in flight, not just "stop starting new
  // syncs". Covers BOTH flags — turning custom clips off has to tear down
  // in-flight outbound sends too, or a transfer that started a moment earlier
  // keeps uploading a clip the user just stopped sharing.
  useEffect(() => {
    if (enabled && customEnabled) return;
    for (const link of linksRef.current.values()) link.close();
    linksRef.current.clear();
    clearPendingRequests();
    requestedHashesRef.current.clear();
    queuedPlanRef.current = [];
    activeRequestPeersRef.current.clear();
  }, [enabled, customEnabled]);

  useEffect(() => {
    return () => {
      for (const link of linksRef.current.values()) link.close();
      linksRef.current.clear();
      clearPendingRequests();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
