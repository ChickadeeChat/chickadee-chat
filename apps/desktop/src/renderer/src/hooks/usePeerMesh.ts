import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { REHOME_CAP, isFreshJoinWelcome, type Peer, type PeerId } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { linkVerdict, onLinkVerdicts, openSignal, sealSignal, type LinkVerdict } from '../lib/spaceCipher';
import { createPeerLink, type Outbound, type PeerLink, type PeerSignal } from '../webrtc/peerLink';
import type { MessageListener, Signaling } from './useSignaling';
import { computeMeshEncoding, softwareH264 } from '../webrtc/encodingParams';
import { ownStageKind } from '../lib/stage';
import { REHOME_FOLLOW_MS, REHOME_GRACE_MS, deriveWants, classifyPeerStreams, planRehome, stageWatcherNames } from '../webrtc/meshLogic';
import {
  HEALTH_TICK_MS,
  deriveHealthUi,
  evaluateHealth,
  initialHealth,
  receiveRelink,
  reconcileMesh,
  selectedPairTypes,
  sumInboundAudioPackets,
  type HealthUi,
  type LinkHealth,
} from '../webrtc/connectionHealthPolicy';
import { micSettled, readOutbound, subscribeOutbound } from '../lib/localCapture';
import { checkNetwork } from '../lib/natCheck';
import { playCue } from '../lib/sfx';
import { decideHealthCue } from '../lib/sfxTriggers';
import { useSetting } from './useSetting';
import { readSetting } from '../lib/settings';
import { readPresence } from '../lib/presence';
import { usePresence } from './usePresence';
import { useCurrentRoom } from './useCurrentRoom';
import { leaveRoom, readCurrentRoom } from '../lib/currentRoom';

export interface RemoteMedia {
  cameraStream: MediaStream | null;
  /**
   * Camera video shares the voice's msid, so a gated video track arriving
   * after "Watch" lands in the SAME MediaStream object: `cameraStream` keeps a
   * stable reference (the audio graph must not rebuild) while this scalar flips
   * null -> trackId so the tile knows to re-bind its <video>.
   */
  cameraVideoId: string | null;
  /**
   * The voice's track id on `cameraStream`. A voice that opens after the camera
   * joins the same stream object, and this is what rebuilds the audio graph.
   */
  cameraAudioId: string | null;
  screenStream: MediaStream | null;
  connectionState: RTCPeerConnectionState;
  /** Stats-derived: connectionState can claim 'connected' while RTP is dead. */
  health: HealthUi;
}

export interface PeerMesh {
  remote: Record<PeerId, RemoteMedia>;
  /** Peers whose link survived a host change but who have not yet arrived on the new server, keyed by their old id. */
  carried: SeenPeer[];
}

/** The stage inputs, the capture and the encoding settings the mesh reads itself. */
export interface PeerMeshOptions {
  iceServers: RTCIceServer[];
  /** Stable across reconnects; decides whether a viewer's subscription set includes us. */
  userId: string;
}

/** Everything the mesh holds for one remote peer, so forgetting a peer is one delete. */
interface RemotePeer {
  /** Null until built, and from a relink's teardown until its rebuild. */
  link: PeerLink | null;
  /** streamId -> received MediaStream, to (re)classify on demand. */
  streams: Map<string, MediaStream>;
  /** The stream id the peer announced for its screen share, while it shares. */
  screenId: string | undefined;
  /**
   * Every stream id the peer has EVER announced as a screen share, kept after it
   * stops. Stopping only replaceTrack(null)s the sender and never renegotiates,
   * so the receiver's `ontrack` never refires and the frozen stream sits in
   * `streams` forever. Without this, classifyPeerStreams falls back to "last
   * non-screen id wins" and can mistake that stale stream for the peer's mic
   * stream: cutting off their VOICE until they reshare.
   */
  knownScreenIds: Set<string>;
  /**
   * What the peer wants from us, derived from its opt-in state (videoSubscriptions
   * + wantsVideo) against our own userId. Nothing until it joins us (opt-in).
   */
  wants: { video: boolean; screenAudio: boolean };
  /** The monitor's entry, seeded with the first link. It survives relinks, so
   * the escalation ladder's attempt count can't reset by relinking. */
  health: LinkHealth | null;
  /** Last UI signal published, so the 2s tick patches React state only on transitions. */
  lastUi: HealthUi;
  /** The peer's CURRENT session id: a re-homed link is re-keyed, so closures read this, never a captured id. */
  id: PeerId;
  /** '' and [] until seeded from the Peer; they decide whether a host change keeps the link. */
  userId: string;
  caps: readonly string[];
  /** Set while the peer has not yet arrived on the new signaling server; the link is closed when it passes. */
  carriedUntil: number | null;
}

/** `peerId`'s record, created empty on first use. */
function recordFor(peers: Map<PeerId, RemotePeer>, peerId: PeerId): RemotePeer {
  let peer = peers.get(peerId);
  if (!peer) {
    peer = {
      id: peerId,
      userId: '',
      caps: [],
      carriedUntil: null,
      link: null,
      streams: new Map(),
      screenId: undefined,
      knownScreenIds: new Set(),
      wants: { video: false, screenAudio: false },
      health: null,
      lastUi: 'ok',
    };
    peers.set(peerId, peer);
  }
  return peer;
}

// Deterministic, symmetric-opposite politeness so both ends agree.
function isPolite(selfId: string | null, peerId: PeerId): boolean {
  return selfId != null ? selfId < peerId : true;
}

/**
 * What a peer's record tells us before its link exists: the share it announced
 * and what it wants from us (against our `userId`). Every arrival seeds both, so
 * a peer already subscribed to us gets the first frame and nobody else does, and
 * a peer who joins mid-share sorts its streams by that id: a room switch keeps a
 * share running and sends no screen-state.
 */
function seedPeer(peers: Map<PeerId, RemotePeer>, peer: Peer, userId: string): void {
  const record = recordFor(peers, peer.id);
  record.userId = peer.userId;
  record.caps = peer.caps;
  if (peer.screenStreamId) {
    record.screenId = peer.screenStreamId;
    record.knownScreenIds.add(peer.screenStreamId);
  }
  record.wants = deriveWants(peer.videoSubscriptions, peer.wantsVideo, userId);
}

/** A relayed handshake, still sealed. */
type SignalMessage = { type: PeerSignal['type']; from: PeerId; box: string };
const MAX_QUEUED_SIGNALS = 64;

/** The verdict on a peer in the roster (`known` first), null when nobody by that id is listed. */
function verdictOf(peerId: PeerId, known?: Peer): LinkVerdict | null {
  const { peers, spacePresence } = readPresence();
  const peer = known ?? peers.find((p) => p.id === peerId) ?? spacePresence.find((p) => p.peer.id === peerId)?.peer;
  return peer ? linkVerdict(peer) : null;
}

/** Whether presence puts a peer in the room we are in; a peer it does not list yet is left to the pending verdict. */
function inOurRoom(peerId: PeerId): boolean {
  const room = readCurrentRoom();
  if (room === null) return false;
  const at = readPresence().spacePresence.find((p) => p.peer.id === peerId);
  return !at || at.roomId === room;
}

/** The records holding a link, as [peerId, link]. */
function linksOf(peers: Map<PeerId, RemotePeer>): [PeerId, PeerLink][] {
  return [...peers].flatMap(([peerId, { link }]): [PeerId, PeerLink][] => (link ? [[peerId, link]] : []));
}

/** The imperative WebRTC objects live in refs; only render-relevant snapshots reach React state. */
export function usePeerMesh(
  signaling: Pick<Signaling, 'subscribe' | 'send' | 'setMirror'>,
  options: PeerMeshOptions,
): PeerMesh {
  const { subscribe, send, setMirror } = signaling;
  const status = usePresence((s) => s.status);

  const { iceServers, userId } = options;
  const roomId = useCurrentRoom();
  const stageKind = usePresence((s) => ownStageKind(s.spotlightHolderId, s.spotlightKind, s.selfId));
  const stageWatcherCount = usePresence((s) => stageWatcherNames(s.peers, userId).length);

  // Kept in a ref so the stable ensureLink callback always sees the latest set.
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;

  const [cameraResolution] = useSetting('cameraResolution');
  const [cameraFramerate] = useSetting('cameraFramerate');
  const [screenResolution] = useSetting('screenResolution');
  const [screenFramerate] = useSetting('screenFramerate');
  const [videoQuality] = useSetting('videoQuality');
  const [audioQuality] = useSetting('audioQuality');
  const [uploadBudgetMbps] = useSetting('uploadBudgetMbps');
  // Session-only: the first software H.264 encoder seen in stats ends H.264 until restart.
  // Mounted at launch, so this is the Hardware acceleration main applied: off leaves no hardware encoder.
  const [hardwareH264, setHardwareH264] = useState(() => readSetting('hardwareAcceleration'));
  useEffect(() => {
    if (!hardwareH264) console.warn('[mesh] no hardware H.264 encoder here; the stage stays on VP8 this session');
  }, [hardwareH264]);
  const encoding = useMemo(
    () =>
      computeMeshEncoding(
        cameraResolution, cameraFramerate, screenResolution, screenFramerate,
        videoQuality, audioQuality, stageKind, stageWatcherCount, uploadBudgetMbps, hardwareH264,
      ),
    [cameraResolution, cameraFramerate, screenResolution, screenFramerate, videoQuality, audioQuality, stageKind, stageWatcherCount, uploadBudgetMbps, hardwareH264],
  );

  // The stable ensureLink reads the latest encoding through this ref.
  const encodingRef = useRef(encoding);
  encodingRef.current = encoding;

  // In a ref so the stable message handler reads the latest.
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const [remote, setRemote] = useState<Record<PeerId, RemoteMedia>>({});
  const [carried, setCarried] = useState<SeenPeer[]>([]);

  const remotePeersRef = useRef<Map<PeerId, RemotePeer>>(new Map());
  const selfIdRef = useRef<PeerId | null>(null);
  /** Pending link↔presence mismatches for reconcileMesh (first-seen stamps). */
  const reconcilePendingRef = useRef<Record<string, number>>({});
  /** Signals from peers not yet allowed a link, replayed in arrival order once they are. */
  const queuedRef = useRef<Map<PeerId, SignalMessage[]>>(new Map());
  /** Peers whose refused handshake is already logged, so a flood cannot fill the log; cleared when their link is built or closed. */
  const refusedRef = useRef<Set<PeerId>>(new Set());
  /** Peers to admit again on the next verdict or health tick. */
  const waitingRef = useRef<Set<PeerId>>(new Set());
  /** Moved by every forgetPeers, so a welcome still awaiting the mic knows it was replaced or left. */
  const rosterGenRef = useRef(0);
  /** Peers that announced `rehome`, and when: a `peer-left` soon after may carry the link instead of closing it. */
  const movingRef = useRef<Map<PeerId, number>>(new Map());

  // Every change to what we send reaches the live links, and cam-state and
  // screen-state are set from the same value, so what we announce is what we send.
  useEffect(() => {
    const apply = (out: Outbound): void => {
      for (const peer of remotePeersRef.current.values()) peer.link?.setOutbound(out);
      setMirror('cam-state', { on: out.camera != null });
      setMirror('screen-state', { streamId: out.screen?.id ?? null });
    };
    apply(readOutbound());
    return subscribeOutbound(apply);
  }, [setMirror]);

  // 'detail' holds hardware H.264 under QP 35, so a game DROPS to ~6 fps where 'motion' softens and holds ~54;
  // VP8 keeps 'detail', since 'motion' sends a still screen at ~8x the bitrate (both measured).
  useEffect(() => {
    const hint = (out: Outbound): void => {
      const track = out.screen?.getVideoTracks()[0];
      if (track) track.contentHint = hardwareH264 ? 'motion' : 'detail';
    };
    hint(readOutbound());
    return subscribeOutbound(hint);
  }, [hardwareH264]);

  // Re-apply video bitrate/framerate caps to every live sender when the quality
  // tier / capture resolution/framerate changes, OR when our stage role or the
  // number of stage watchers changes (both shift the effective caps: stage vs
  // thumbnail role, and the adaptive per-viewer budget). encodingRef already holds
  // the fresh config; this pushes it to existing senders without renegotiation.
  // `encoding` changes identity only with its ten inputs, so a device pick or a
  // processing toggle pushes no setParameters.
  useEffect(() => {
    for (const peer of remotePeersRef.current.values()) peer.link?.applyEncoding();
  }, [encoding]);


  const patchRemote = useCallback((peerId: PeerId, patch: Partial<RemoteMedia>) => {
    setRemote((prev) => {
      const current = prev[peerId] ?? {
        cameraStream: null,
        cameraVideoId: null,
        cameraAudioId: null,
        screenStream: null,
        connectionState: 'new' as const,
        health: 'ok' as const,
      };
      return { ...prev, [peerId]: { ...current, ...patch } };
    });
  }, []);

  // Sort a peer's received streams into camera vs screen slots, matching the
  // screen by the id the peer announced (via screen-state / welcome). Recomputed
  // whenever a stream arrives or the announced screen id changes, so it is
  // robust to either ordering.
  const recomputeRemote = useCallback(
    (peerId: PeerId, { streams, screenId, knownScreenIds }: RemotePeer) => {
      // Exclude any id that was ever this peer's screen share but isn't the
      // CURRENT one: a stopped share's now-silent stream must never be
      // eligible for the camera/voice slot (see RemotePeer.knownScreenIds).
      const candidateIds = [...streams.keys()].filter((id) => id === screenId || !knownScreenIds.has(id));
      // Classify by id (pure, unit-tested), then look the MediaStream objects back
      // up. Keep the raw MediaStream reference stable: the per-peer audio graph
      // (ParticipantTile) sources from cameraStream and must not rebuild when a
      // gated video track is later added to the same object. The video tile re-binds
      // off the cameraVideoId scalar below instead of a new ref.
      const { cameraStreamId, screenStreamId } = classifyPeerStreams(candidateIds, screenId);
      const cameraStream = (cameraStreamId && streams.get(cameraStreamId)) || null;
      const screenStream = (screenStreamId && streams.get(screenStreamId)) || null;
      const cameraVideoId = cameraStream?.getVideoTracks()[0]?.id ?? null;
      const cameraAudioId = cameraStream?.getAudioTracks()[0]?.id ?? null;
      patchRemote(peerId, { cameraStream, cameraVideoId, cameraAudioId, screenStream });
    },
    [patchRemote],
  );

  const recordRemoteStream = useCallback(
    (peerId: PeerId, stream: MediaStream) => {
      const peer = recordFor(remotePeersRef.current, peerId);
      peer.streams.set(stream.id, stream);
      recomputeRemote(peerId, peer);
    },
    [recomputeRemote],
  );

  const refuse = useCallback((peerId: PeerId) => {
    if (refusedRef.current.has(peerId)) return;
    refusedRef.current.add(peerId);
    console.warn(`[mesh] ${peerId} handshake refused`);
  }, []);

  /** Opens a sealed handshake and gives it, in the order sent, to whichever link the peer has by then. */
  const receive = useCallback(
    ({ from, type, box }: SignalMessage) => {
      openSignal(from, type, null, box, (payload) => {
        if (!payload) return refuse(from);
        void remotePeersRef.current.get(from)?.link?.handleSignal({ type, ...payload } as PeerSignal);
      });
    },
    [refuse],
  );

  const ensureLink = useCallback(
    (peerId: PeerId): PeerLink => {
      const peer = recordFor(remotePeersRef.current, peerId);
      if (peer.link) return peer.link;

      refusedRef.current.delete(peerId);
      const link = createPeerLink({
        peerId,
        polite: () => isPolite(selfIdRef.current, peer.id),
        outbound: readOutbound(),
        iceServers: iceServersRef.current,
        send: ({ type, ...payload }) => {
          const to = peer.id;
          sealSignal(to, type, null, payload, (box) => send({ type, to, box }));
        },
        onRemoteStream: (stream) => recordRemoteStream(peer.id, stream),
        onConnectionState: (connectionState) => patchRemote(peer.id, { connectionState }),
        getEncoding: () => encodingRef.current,
      });

      peer.link = link;
      patchRemote(peerId, { connectionState: link.pc.connectionState });
      // Seed the health entry only when absent: a relink carries the previous
      // entry (and its attempt count) forward so the ladder can't loop forever.
      if (!peer.health) peer.health = initialHealth(Date.now());

      // What this peer has opted into releases what the link holds, so a peer
      // already subscribed to us gets our camera and share at once, and nobody else does.
      link.setMediaActive(peer.wants);
      return link;
    },
    [send, patchRemote, recordRemoteStream],
  );

  const closeLink = useCallback((peerId: PeerId) => {
    refusedRef.current.delete(peerId);
    remotePeersRef.current.get(peerId)?.link?.close();
    remotePeersRef.current.delete(peerId);
    setRemote((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
    setCarried((prev) => (prev.some((c) => c.id === peerId) ? prev.filter((c) => c.id !== peerId) : prev));
  }, []);

  /** A kept link's record moves to its peer's new session id; the old id's pending state goes with it. */
  const rekey = useCallback((oldId: PeerId, newId: PeerId) => {
    const record = remotePeersRef.current.get(oldId);
    if (!record) return;
    remotePeersRef.current.delete(oldId);
    record.id = newId;
    record.carriedUntil = null;
    remotePeersRef.current.set(newId, record);
    setRemote((prev) => {
      if (!(oldId in prev)) return prev;
      const { [oldId]: media, ...rest } = prev;
      return { ...rest, [newId]: media };
    });
    queuedRef.current.delete(oldId);
    refusedRef.current.delete(oldId);
    waitingRef.current.delete(oldId);
    delete reconcilePendingRef.current[oldId];
    setCarried((prev) => (prev.some((c) => c.id === oldId) ? prev.filter((c) => c.id !== oldId) : prev));
  }, []);

  /**
   * Scoped teardown of ONE link for a rebuild. The record keeps what the peer
   * told us (its share is still live, its opt-ins still hold) and its health
   * entry (the ladder's attempt count must survive). The old pc's streams are
   * dead, so the remote snapshot resets to let the fresh pc's ontrack
   * repopulate it.
   */
  const dropLinkForRebuild = useCallback(
    (peerId: PeerId) => {
      const peer = remotePeersRef.current.get(peerId);
      if (peer) {
        peer.link?.close();
        peer.link = null;
        peer.streams.clear();
      }
      patchRemote(peerId, {
        cameraStream: null,
        cameraVideoId: null,
        cameraAudioId: null,
        screenStream: null,
        connectionState: 'new',
      });
    },
    [patchRemote],
  );

  /** Push a health transition into the remote snapshot (only on change; the
   * monitor ticks every 2s and must not re-render tiles per tick). */
  const publishHealth = useCallback(
    (peerId: PeerId, peer: RemotePeer, health: LinkHealth) => {
      const ui = deriveHealthUi(health);
      if (peer.lastUi === ui) return;
      peer.lastUi = ui;
      if (ui === 'unreachable') console.info(`[mesh] ${peerId} unreachable`);
      else if (ui === 'failed') console.info(`[mesh] ${peerId} lost`);
      patchRemote(peerId, { health: ui });
      playCue(decideHealthCue(ui));
      if (ui === 'unreachable') void checkNetwork(iceServersRef.current);
    },
    [patchRemote],
  );

  /**
   * The one way a link is built for a peer. Never optimistic: the first RTCPeerConnection already
   * hands over our ICE candidates, and so our IP, so a peer gets none before 'allow'.
   */
  const admit = useCallback(
    (peerId: PeerId, known?: Peer) => {
      const verdict = verdictOf(peerId, known);
      if (verdict === 'allow') {
        waitingRef.current.delete(peerId);
        ensureLink(peerId);
        const queued = queuedRef.current.get(peerId);
        queuedRef.current.delete(peerId);
        for (const msg of queued ?? []) receive(msg);
      } else if (verdict === null || verdict === 'pending') {
        waitingRef.current.add(peerId);
      } else {
        queuedRef.current.delete(peerId);
        waitingRef.current.delete(peerId);
        if (remotePeersRef.current.get(peerId)?.link) closeLink(peerId);
      }
    },
    [ensureLink, closeLink, receive],
  );

  /** Admits every waiting peer, and closes a link whose peer now lacks the key (or we do); a pending verdict leaves a link alone. */
  const reevaluate = useCallback(() => {
    for (const peerId of [...waitingRef.current]) admit(peerId);
    for (const [peerId, { link }] of [...remotePeersRef.current]) {
      if (!link) continue;
      const verdict = verdictOf(peerId);
      if (verdict === 'we-lack-key' || verdict === 'they-lack-key') closeLink(peerId);
    }
  }, [admit, closeLink]);

  useEffect(() => onLinkVerdicts(reevaluate), [reevaluate]);

  /**
   * One end's step of a relink (a fresh pc mints a new DTLS certificate, so an
   * offer can never be accepted by the peer's OLD pc: both ends drop their half).
   * Only the impolite end builds and offers; the polite end waits for that offer,
   * and the reconcile backstop builds if it never comes. The relink goes out
   * before ensureLink so it precedes the fresh offer in the socket's FIFO order.
   */
  const rebuildPair = useCallback(
    (peerId: PeerId, tell: boolean) => {
      // No health reset here: the caller stored the ladder's transition
      // (evaluateHealth's relink, or receiveRelink's accept) beforehand.
      dropLinkForRebuild(peerId);
      if (tell) send({ type: 'relink', to: peerId });
      if (!isPolite(selfIdRef.current, peerId)) admit(peerId);
    },
    [dropLinkForRebuild, send, admit],
  );

  /** Every link closed and every peer forgotten, except the ids in `keep`: a welcome's fresh roster, or the call's end. */
  const forgetPeers = useCallback((keep?: ReadonlySet<PeerId>) => {
    rosterGenRef.current += 1;
    movingRef.current.clear();
    for (const [id, peer] of remotePeersRef.current) {
      if (keep?.has(id)) continue;
      peer.link?.close();
      remotePeersRef.current.delete(id);
    }
    queuedRef.current.clear();
    refusedRef.current.clear();
    waitingRef.current.clear();
    reconcilePendingRef.current = {};
    setRemote((prev) => {
      const kept = Object.fromEntries(Object.entries(prev).filter(([id]) => keep?.has(id)));
      return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
    });
    setCarried((prev) => (prev.length ? prev.filter((c) => keep?.has(c.id)) : prev));
  }, []);

  // Leaving or switching ends the old room's links at once, not at the next welcome: on a stalled socket our mic would
  // otherwise go on reaching the room we left. lib/localCapture.ts ends the camera, share and mic by itself on a leave.
  useEffect(() => {
    forgetPeers();
    if (roomId === null) selfIdRef.current = null;
  }, [roomId, forgetPeers]);

  // Past the reconnect burst the room stays while its call goes on peer to peer, and is left once no link is alive:
  // a signaling retry that lands hours later must not drop anyone back into a call they forgot. A link not yet connected
  // never gets there without signaling, while a disconnected one may still recover on its own.
  useEffect(() => {
    if (status !== 'error' || roomId === null) return;
    if (!Object.values(remote).some((r) => r.connectionState === 'connected' || r.connectionState === 'disconnected')) leaveRoom();
  }, [status, roomId, remote]);

  // React to signaling messages: set up / tear down links and route negotiation.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      switch (msg.type) {
        case 'welcome': {
          // A welcome rebuilds every link (local capture is kept), since a new room holds other peers and a
          // peer that stayed on a live server tore down its half to our old id. After a reconnect (the listener
          // runs before presence takes the welcome, so the status is still the old one), a connected link whose
          // peer lists `rehome` is kept under its peer's new id, or carried until that peer arrives.
          const { status: before, peers: previous } = readPresence();
          const { keep, carry } =
            isFreshJoinWelcome(msg) && (before === 'reconnecting' || before === 'error')
              ? planRehome(
                  [...remotePeersRef.current.values()].flatMap((r) =>
                    r.link ? [{ id: r.id, userId: r.userId, caps: r.caps, connected: r.link.pc.connectionState === 'connected' }] : [],
                  ),
                  msg.peers,
                )
              : { keep: [], carry: [] };
          const snapshots = new Map(
            carry.flatMap((id) => {
              const known = previous.find((p) => p.id === id);
              return known ? [[id, { ...known, speaking: false }] as const] : [];
            }),
          );
          selfIdRef.current = msg.selfId;
          forgetPeers(new Set([...keep.map(([oldId]) => oldId), ...carry]));
          for (const [oldId, newId] of keep) rekey(oldId, newId);
          const until = Date.now() + REHOME_GRACE_MS;
          for (const id of carry) {
            const record = remotePeersRef.current.get(id);
            if (record) record.carriedUntil = until;
          }
          setCarried((prev) => carry.flatMap((id) => snapshots.get(id) ?? prev.find((c) => c.id === id) ?? []));
          for (const peer of msg.peers) seedPeer(remotePeersRef.current, peer, userIdRef.current);
          const rekeyed = new Set(keep.map(([, newId]) => newId));
          const gen = rosterGenRef.current;
          void (async () => {
            await micSettled();
            if (gen !== rosterGenRef.current) return;
            // A peer that left meanwhile lost its record; one that joined admitted itself.
            for (const peer of msg.peers) if (!rekeyed.has(peer.id) && remotePeersRef.current.has(peer.id)) admit(peer.id, peer);
          })();
          break;
        }
        case 'peer-joined': {
          const waiting = [...remotePeersRef.current.values()].find((r) => r.carriedUntil !== null && r.userId === msg.peer.userId);
          if (waiting) {
            const link = { id: waiting.id, userId: waiting.userId, caps: waiting.caps, connected: waiting.link?.pc.connectionState === 'connected' };
            if (planRehome([link], [msg.peer]).keep.length) {
              rekey(waiting.id, msg.peer.id);
              seedPeer(remotePeersRef.current, msg.peer, userIdRef.current);
              break;
            }
            closeLink(waiting.id);
          }
          seedPeer(remotePeersRef.current, msg.peer, userIdRef.current);
          admit(msg.peer.id, msg.peer);
          break;
        }
        case 'rehome':
          movingRef.current.set(msg.from, Date.now());
          break;
        case 'peer-left': {
          queuedRef.current.delete(msg.peerId);
          waitingRef.current.delete(msg.peerId);
          const record = remotePeersRef.current.get(msg.peerId);
          const announced = movingRef.current.get(msg.peerId);
          movingRef.current.delete(msg.peerId);
          // A peer that just announced `rehome` is moving the call, not leaving it, but any member can announce one: its link is
          // carried only while a host above ours exists to follow it to, and only until we follow, which the fresh welcome
          // carries on; one we do not follow is closed by the health tick, so a kick or ban cannot be outlasted.
          const moving = announced !== undefined && Date.now() - announced < REHOME_FOLLOW_MS && readPresence().usingFallback;
          if (moving && record?.link?.pc.connectionState === 'connected' && record.caps.includes(REHOME_CAP)) {
            record.carriedUntil = Date.now() + REHOME_FOLLOW_MS;
            // Listeners run before presence, so the roster still lists it.
            const known = readPresence().peers.find((p) => p.id === msg.peerId);
            if (known) setCarried((prev) => [...prev.filter((c) => c.id !== msg.peerId), { ...known, speaking: false }]);
          } else closeLink(msg.peerId);
          break;
        }
        case 'offer':
        case 'answer':
        case 'ice-candidate': {
          const signal = { type: msg.type, from: msg.from, box: msg.box };
          if (remotePeersRef.current.get(msg.from)?.link) {
            receive(signal);
            break;
          }
          // Relayed before the server saw us leave or switch: it lands after that room's links are gone.
          if (!inOurRoom(msg.from)) break;
          const verdict = verdictOf(msg.from);
          if (verdict === 'we-lack-key' || verdict === 'they-lack-key') break;
          const queue = queuedRef.current.get(msg.from) ?? [];
          queue.push(signal);
          // Capped so a flood from a peer still being checked cannot grow memory.
          if (queue.length > MAX_QUEUED_SIGNALS) queue.shift();
          queuedRef.current.set(msg.from, queue);
          admit(msg.from);
          break;
        }
        case 'relink': {
          if (verdictOf(msg.from) !== 'allow') break;
          // The peer is rebuilding our pair: we drop our half and, as the impolite
          // end, build it; as the polite end we wait for its offer (FIFO on this
          // socket), with the reconcile backstop if it never arrives.
          const peer = remotePeersRef.current.get(msg.from);
          const now = Date.now();
          const { next, action } = receiveRelink(
            peer?.health ?? initialHealth(now),
            isPolite(selfIdRef.current, msg.from),
            peer?.link?.pc.connectionState ?? 'new',
            now,
          );
          if (action === 'ignore') break;
          if (peer) {
            peer.health = next;
            publishHealth(msg.from, peer, next);
          }
          rebuildPair(msg.from, false);
          break;
        }
        case 'screen-state': {
          const peer = recordFor(remotePeersRef.current, msg.from);
          if (msg.streamId) {
            peer.screenId = msg.streamId;
            peer.knownScreenIds.add(msg.streamId);
          } else {
            peer.screenId = undefined;
          }
          recomputeRemote(msg.from, peer);
          break;
        }
        case 'sink-state': {
          // A peer changed who they've joined and/or their dock state: recompute
          // what they want from us and apply it to just their link. Mic/voice is
          // never affected (separate sender).
          const peer = recordFor(remotePeersRef.current, msg.from);
          peer.wants = deriveWants(msg.subscriptions, msg.wantsVideo, userIdRef.current);
          peer.link?.setMediaActive(peer.wants);
          break;
        }
      }
    };
    return subscribe(handle);
  }, [subscribe, admit, closeLink, rekey, rebuildPair, publishHealth, forgetPeers, recomputeRemote, receive, refuse]);

  // Health monitor: the one interval in this hook (setInterval, never rAF; it
  // must keep firing while minimized; backgroundThrottling:false protects it).
  // Each tick polls every link's getStats() for inbound-audio packet counts and
  // runs the pure escalation ladder (evaluateHealth): silent stalls the ICE
  // layer never reports → restartIce → relink → give up. Gated on 'connected':
  // during a signaling drop the mesh idles by design (restart/relink need the
  // relay anyway; P2P media itself survives the blip), and the re-welcome
  // keeps the links a re-home can and rebuilds the rest.
  useEffect(() => {
    if (status !== 'connected') return;
    let cancelled = false;
    const timer = setInterval(() => {
      reevaluate();
      void (async () => {
        const sampled = await Promise.all(
          linksOf(remotePeersRef.current).map(async ([peerId, link]) => {
            try {
              const report = await link.pc.getStats();
              const entries = [...report.values()];
              // Only a link not yet connected pays for the pair lookup.
              const pair = remotePeersRef.current.get(peerId)?.health?.everConnected ? null : selectedPairTypes(report);
              return [peerId, link, sumInboundAudioPackets(entries), softwareH264(entries), pair] as const;
            } catch {
              // Stats unavailable (pc closing): report the old count = "frozen".
              return [peerId, link, remotePeersRef.current.get(peerId)?.health?.packets ?? 0, false, null] as const;
            }
          }),
        );
        if (cancelled) return;
        if (sampled.some(([, , , software]) => software)) setHardwareH264(false);
        const now = Date.now();
        for (const [peerId, link, packetsNow, , pair] of sampled) {
          const peer = remotePeersRef.current.get(peerId);
          // The link may have been torn down while getStats was in flight.
          // A carried peer is not on this server, so no relink can reach it.
          if (!peer || peer.link !== link || peer.carriedUntil !== null) continue;
          const h = peer.health ?? initialHealth(now);
          const { next, action } = evaluateHealth(h, link.pc.connectionState, packetsNow, now);
          peer.health = next;
          if (!h.everConnected && next.everConnected) console.info(`[mesh] ${peerId} connected ${pair ?? 'unknown'}`);
          publishHealth(peerId, peer, next);
          if (action !== 'none') console.info(`[mesh] ${peerId} ${action}`);
          if (action === 'restart-ice') link.restartIce();
          else if (action === 'relink') rebuildPair(peerId, true);
        }
        // Reconciliation backstop: a link whose peer is gone (missed peer-left)
        // closes; a peer left linkless (lost relink offer) gets a fresh link.
        for (const peer of [...remotePeersRef.current.values()]) {
          if (peer.carriedUntil === null) continue;
          const state = peer.link?.pc.connectionState;
          if (now >= peer.carriedUntil || state === 'failed' || state === 'closed') closeLink(peer.id);
        }
        const { peers } = readPresence();
        const { close, create, nextPending } = reconcileMesh(
          linksOf(remotePeersRef.current).filter(([peerId]) => remotePeersRef.current.get(peerId)?.carriedUntil === null).map(([peerId]) => peerId),
          peers.map((p) => p.id),
          reconcilePendingRef.current,
          now,
        );
        reconcilePendingRef.current = nextPending;
        for (const id of close) closeLink(id);
        for (const id of create) {
          const peer = peers.find((p) => p.id === id);
          if (!peer) continue;
          seedPeer(remotePeersRef.current, peer, userIdRef.current);
          admit(id, peer);
        }
      })();
    }, HEALTH_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [status, publishHealth, rebuildPair, closeLink, admit, reevaluate]);

  // Final cleanup on unmount.
  useEffect(() => forgetPeers, [forgetPeers]);

  return { remote, carried };
}
