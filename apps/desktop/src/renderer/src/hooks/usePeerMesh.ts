import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PeerId } from '@chickadee/shared';
import { createPeerLink, NO_OUTBOUND, type Outbound, type PeerLink } from '../webrtc/peerLink';
import type { MessageListener, Signaling } from './useSignaling';
import {
  deriveMediaProfile,
  encodingSignature,
  mediaSettingsSignature,
  type MediaSettings,
} from '../webrtc/mediaProfile';
import { isStaleDeviceError } from '../webrtc/mediaConstraints';
import { deriveWants, classifyPeerStreams } from '../webrtc/meshLogic';
import {
  HEALTH_TICK_MS,
  deriveHealthUi,
  evaluateHealth,
  initialHealth,
  rebuiltHealth,
  reconcileMesh,
  sumInboundAudioPackets,
  type HealthPhase,
  type HealthUi,
  type LinkHealth,
} from '../webrtc/connectionHealthPolicy';
import { useAutoClearError } from './useAutoClearError';
import { useScreenCapture } from './useScreenCapture';
import { useLocalMedia } from './useLocalMedia';
import { useSetting } from './useSetting';
import { readPresence } from '../lib/presence';
import { writeSetting } from '../lib/settings';
import { usePresence } from './usePresence';
import { useCurrentRoom } from './useCurrentRoom';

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
  localStream: MediaStream | null;
  /** Our camera, for our own view. */
  localCameraStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  /** Set when we couldn't get a mic (listen-only fallback). */
  micError: string | null;
  cameraEnabled: boolean;
  cameraError: string | null;
  sharingScreen: boolean;
  screenError: string | null;
  remote: Record<PeerId, RemoteMedia>;
  /** Opens the mic unless it is open; App retries a failed one with it after a device appears. */
  prepareMedia: () => void;
  setMicEnabled: (on: boolean) => void;
  toggleCamera: () => void;
  startScreenShare: (sourceId: string, withAudio: boolean) => void;
  stopScreenShare: () => void;
  analyserNode: AnalyserNode | null;
  setCameraError: (error: string | null) => void;
}

/** The stage inputs come from App; the capture and encoding settings the mesh reads itself. */
export interface PeerMeshOptions {
  iceServers: RTCIceServer[];
  stageKind: MediaSettings['stageKind'];
  stageWatcherCount: number;
  /** Stable across reconnects; decides whether a viewer's subscription set includes us. */
  userId: string;
  onHealthChange?: (peerId: PeerId, health: HealthUi) => void;
  /** Keep the mic open outside a room, for Settings' mic test. */
  keepMic?: boolean;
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
   * stream — cutting off their VOICE until they reshare.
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
}

/** `peerId`'s record, created empty on first use. */
function recordFor(peers: Map<PeerId, RemotePeer>, peerId: PeerId): RemotePeer {
  let peer = peers.get(peerId);
  if (!peer) {
    peer = {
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

  const { iceServers, stageKind, stageWatcherCount, userId, onHealthChange, keepMic = false } = options;
  const roomId = useCurrentRoom();

  const onHealthChangeRef = useRef(onHealthChange);
  onHealthChangeRef.current = onHealthChange;

  // Kept in a ref so the stable ensureLink callback always sees the latest set.
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;

  const [noiseSuppression] = useSetting('noiseSuppression');
  const [echoCancellation] = useSetting('echoCancellation');
  const [autoGainControl] = useSetting('autoGainControl');
  const [inputDeviceId] = useSetting('inputDeviceId');
  const [micVolume] = useSetting('micVolume');
  const [cameraDeviceId] = useSetting('cameraDeviceId');
  const [cameraResolution] = useSetting('cameraResolution');
  const [cameraFramerate] = useSetting('cameraFramerate');
  const [screenResolution] = useSetting('screenResolution');
  const [screenFramerate] = useSetting('screenFramerate');
  const [videoQuality] = useSetting('videoQuality');
  const [audioQuality] = useSetting('audioQuality');
  const [uploadBudgetMbps] = useSetting('uploadBudgetMbps');
  const media: MediaSettings = {
    noiseSuppression, echoCancellation, autoGainControl, inputDeviceId, micVolume,
    cameraDeviceId, cameraResolution, cameraFramerate, screenResolution, screenFramerate,
    videoQuality, audioQuality, stageKind, stageWatcherCount,
    uploadBudgetBps: uploadBudgetMbps > 0 ? uploadBudgetMbps * 1_000_000 : 0,
  };

  // Memoised on a value signature, since `media` is a fresh literal every render:
  // a re-render that changes nothing cannot re-acquire the mic or renegotiate.
  const mediaSignature = mediaSettingsSignature(media);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature IS the dependency
  const profile = useMemo(() => deriveMediaProfile(media), [mediaSignature]);

  // One ref for every capture/encoding decision. The stable callbacks below
  // (ensureLink, toggleCamera, startScreenShare) read the latest through it;
  // closing over the values directly left a resolution change unseen until some
  // unrelated dependency happened to recreate the callback.
  const profileRef = useRef(profile);
  profileRef.current = profile;

  // Narrower than the profile: pushing sender parameters is not free, so a
  // mic-volume change must not renegotiate encoding on every link.
  const encodingKey = encodingSignature(media);

  // In a ref so the stable message handler reads the latest.
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const cameraEnabled = localCameraStream != null;
  const [cameraError, setCameraError] = useAutoClearError();
  const [remote, setRemote] = useState<Record<PeerId, RemoteMedia>>({});

  const remotePeersRef = useRef<Map<PeerId, RemotePeer>>(new Map());
  const selfIdRef = useRef<PeerId | null>(null);
  /** Pending link↔presence mismatches for reconcileMesh (first-seen stamps). */
  const reconcilePendingRef = useRef<Record<string, number>>({});
  const disposedRef = useRef(false);

  // What every link sends; a new link starts from it.
  const outboundRef = useRef<Outbound>(NO_OUTBOUND);
  const setOutbound = useCallback((change: Partial<Outbound>) => {
    outboundRef.current = { ...outboundRef.current, ...change };
    for (const peer of remotePeersRef.current.values()) peer.link?.setOutbound(outboundRef.current);
  }, []);

  const {
    sharingScreen,
    localScreenStream,
    screenError,
    startScreenShare,
    stopScreenShare,
    resetScreenState,
  } = useScreenCapture({ setOutbound, profileRef, disposedRef, setMirror });

  const {
    localStream,
    micError,
    analyserNode,
    ensureLocalStream,
    prepareMedia,
    setMicEnabled,
    resetLocalMedia,
  } = useLocalMedia({
    setOutbound,
    profileRef,
    micVolume: profile.micVolume,
    disposedRef,
  });
  // endCall is a stable callback, so it reaches the current reset through a ref.
  const resetLocalMediaRef = useRef(resetLocalMedia);
  resetLocalMediaRef.current = resetLocalMedia;
  // endCall is a stable callback, so it reaches the current reset through a ref.
  const resetScreenStateRef = useRef(resetScreenState);
  resetScreenStateRef.current = resetScreenState;


  // Re-apply video bitrate/framerate caps to every live sender when the quality
  // tier / capture resolution/framerate changes, OR when our stage role or the
  // number of stage watchers changes (both shift the effective caps: stage vs
  // thumbnail role, and the adaptive per-viewer budget). encodingRef already holds
  // the fresh config; this pushes it to existing senders without renegotiation.
  useEffect(() => {
    for (const peer of remotePeersRef.current.values()) peer.link?.applyEncoding();
  }, [encodingKey]);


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
      // CURRENT one — a stopped share's now-silent stream must never be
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

  // What a viewer wants from us, derived from their opt-in state against our
  // own userId: screen audio while they're subscribed to us; video while
  // subscribed AND rendering (not docked). Camera + screen video move together.
  const computeWants = useCallback(
    (subscriptions: string[] | undefined, wantsVideo: boolean): { video: boolean; screenAudio: boolean } =>
      deriveWants(subscriptions, wantsVideo, userIdRef.current),
    [],
  );

  const ensureLink = useCallback(
    (peerId: PeerId): PeerLink => {
      const peer = recordFor(remotePeersRef.current, peerId);
      if (peer.link) return peer.link;

      // Deterministic, symmetric-opposite politeness so both ends agree.
      const selfId = selfIdRef.current;
      const polite = selfId != null ? selfId < peerId : true;

      const link = createPeerLink({
        peerId,
        polite,
        outbound: outboundRef.current,
        iceServers: iceServersRef.current,
        send,
        onRemoteStream: (stream) => recordRemoteStream(peerId, stream),
        onConnectionState: (connectionState) => patchRemote(peerId, { connectionState }),
        getEncoding: () => profileRef.current.encoding,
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
    remotePeersRef.current.get(peerId)?.link?.close();
    remotePeersRef.current.delete(peerId);
    setRemote((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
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

  /**
   * Initiator side of a relink: tear down our link, tell the peer to do the
   * same (a fresh pc mints a new DTLS certificate, so its offer can never be
   * accepted by the peer's OLD pc — both sides must rebuild), then recreate.
   * The relink message goes out before ensureLink so it precedes our fresh
   * offer in the socket's FIFO order.
   */
  const relinkPeer = useCallback(
    (peerId: PeerId) => {
      // No health reset here: the tick stored the reducer's relink transition,
      // which rebuilds the entry, before dispatching this action.
      dropLinkForRebuild(peerId);
      send({ type: 'relink', to: peerId });
      ensureLink(peerId);
    },
    [dropLinkForRebuild, send, ensureLink],
  );

  /** Push a health transition into the remote snapshot (only on change — the
   * monitor ticks every 2s and must not re-render tiles per tick). */
  const publishHealth = useCallback(
    (peerId: PeerId, peer: RemotePeer, phase: HealthPhase) => {
      const ui = deriveHealthUi(phase);
      if (peer.lastUi === ui) return;
      peer.lastUi = ui;
      patchRemote(peerId, { health: ui });
      onHealthChangeRef.current?.(peerId, ui);
    },
    [patchRemote],
  );

  /** Every link closed and every peer forgotten: a welcome's fresh roster, or the call's end. */
  const forgetPeers = useCallback(() => {
    for (const peer of remotePeersRef.current.values()) peer.link?.close();
    remotePeersRef.current.clear();
    reconcilePendingRef.current = {};
    setRemote({});
  }, []);

  /** Ends the call: every link, the camera and the share, and the mic unless `keepMic`. */
  const endCall = useCallback((keepMic: boolean) => {
    // A held mic stays live, so what guards its late acquisitions and its unplug must not trip.
    if (!keepMic) disposedRef.current = true;
    forgetPeers();
    if (!keepMic) resetLocalMediaRef.current();
    resetScreenStateRef.current();
    for (const track of outboundRef.current.camera?.getTracks() ?? []) track.stop();

    selfIdRef.current = null;
    outboundRef.current = keepMic ? { ...NO_OUTBOUND, mic: outboundRef.current.mic } : NO_OUTBOUND;
    setLocalCameraStream(null);
    setCameraError(null);
  }, [forgetPeers]);

  // Local media follows the current room: entering one opens the mic, leaving
  // ends the call, and outside a room only Settings keeps the mic.
  useEffect(() => {
    if (!roomId) endCall(keepMic);
    if (roomId || keepMic) prepareMedia();
  }, [roomId, keepMic, endCall, prepareMedia]);


  /** The id the live camera was ACTUALLY opened with, '' after a stale-device fallback. */
  const openedCameraDeviceIdRef = useRef('');

  // Mirrors useLocalMedia's acquireMicStream: one retry against the default
  // device when the pinned one turns out to be gone, clearing the persisted id
  // so it isn't re-pinned on every attempt.
  const acquireCameraStream = useCallback(async (deviceId: string): Promise<MediaStream> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: profileRef.current.cameraConstraintsFor(deviceId),
      });
      openedCameraDeviceIdRef.current = deviceId;
      return stream;
    } catch (err) {
      if (!deviceId || !isStaleDeviceError(err)) throw err;
      profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, cameraDeviceId: '' });
      writeSetting('cameraDeviceId', '');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: profileRef.current.cameraConstraintsFor(''),
      });
      openedCameraDeviceIdRef.current = '';
      return stream;
    }
  }, []);

  const stopCamera = useCallback(() => {
    const camera = outboundRef.current.camera;
    setOutbound({ camera: null });
    for (const track of camera?.getTracks() ?? []) track.stop();
    setLocalCameraStream(null);
  }, [setOutbound]);

  const toggleCamera = useCallback(() => {
    if (outboundRef.current.camera) {
      stopCamera();
      return;
    }
    setCameraError(null);
    void (async () => {
      try {
        const camStream = await acquireCameraStream(profileRef.current.cameraDeviceId);
        const videoTrack = camStream.getVideoTracks()[0];
        if (!videoTrack) return;
        // Hint the encoder this is camera motion (favor smooth frame rate /
        // motion compensation over per-frame detail).
        videoTrack.contentHint = 'motion';
        if (disposedRef.current) {
          videoTrack.stop();
          return;
        }

        setOutbound({ camera: camStream });
        // Auto-disable if the camera is unplugged or revoked.
        videoTrack.onended = () => stopCamera();

        setLocalCameraStream(camStream);
      } catch (err) {
        console.error('camera getUserMedia failed', err);
        setCameraError('Could not start the camera.');
      }
    })();
  }, [stopCamera, acquireCameraStream, setOutbound]);

  // Keyed on the state, so every way the camera stops reaches the Local Peer:
  // ending the call resets it without going through stopCamera.
  useEffect(() => setMirror('cam-state', { on: cameraEnabled }), [cameraEnabled, setMirror]);

  // A camera pick while the camera is live restarts it — stop + start, not a
  // hot-swap: unlike the mic there is no audio graph to rebuild and no sender
  // that must not drop, so a brief black frame is the whole cost. Compared
  // against the id ACTUALLY opened rather than the previous setting, so the
  // stale-device fallback (which re-derives to '' and then persists '') can't
  // trigger a second, pointless restart on an already-degraded path.
  useEffect(() => {
    if (!outboundRef.current.camera) return;
    if (openedCameraDeviceIdRef.current === profile.cameraDeviceId) return;
    stopCamera();
    toggleCamera();
  }, [profile.cameraDeviceId, stopCamera, toggleCamera]);


  // React to signaling messages: set up / tear down links and route negotiation.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      switch (msg.type) {
        case 'welcome': {
          // Every welcome rebuilds every link (local media streams are kept): a
          // new room holds other peers, and after a reconnect peers tore down
          // their links to our old id.
          selfIdRef.current = msg.selfId;
          forgetPeers();
          for (const peer of msg.peers) {
            const record = recordFor(remotePeersRef.current, peer.id);
            if (peer.screenStreamId) {
              record.screenId = peer.screenStreamId;
              record.knownScreenIds.add(peer.screenStreamId);
            }
            // Seed before ensureLink so a peer already subscribed to us (e.g. across
            // our own reconnect) receives the first frame, and nobody else does.
            record.wants = computeWants(peer.videoSubscriptions, peer.wantsVideo);
          }
          void (async () => {
            await ensureLocalStream();
            for (const peer of msg.peers) ensureLink(peer.id);
          })();
          break;
        }
        case 'peer-joined':
          // Seed before ensureLink with whatever this peer has already opted into.
          recordFor(remotePeersRef.current, msg.peer.id).wants = computeWants(
            msg.peer.videoSubscriptions,
            msg.peer.wantsVideo,
          );
          ensureLink(msg.peer.id);
          break;
        case 'peer-left':
          closeLink(msg.peerId);
          break;
        case 'offer':
        case 'answer':
        case 'ice-candidate':
          void ensureLink(msg.from).handleSignal(msg);
          break;
        case 'relink': {
          // The peer is rebuilding our pair: drop our side and wait — its fresh
          // offer follows on this socket (FIFO) and the offer case above
          // recreates the link. The entry is rebuilt here because this end never
          // runs the reducer's relink transition. If the offer got lost too, the
          // reconcile backstop recreates the link from our side.
          dropLinkForRebuild(msg.from);
          const peer = remotePeersRef.current.get(msg.from);
          if (peer?.health) peer.health = rebuiltHealth(peer.health, Date.now());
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
          peer.wants = computeWants(msg.subscriptions, msg.wantsVideo);
          peer.link?.setMediaActive(peer.wants);
          break;
        }
      }
    };
    return subscribe(handle);
  }, [subscribe, ensureLocalStream, ensureLink, closeLink, dropLinkForRebuild, forgetPeers, recomputeRemote, computeWants]);

  // Health monitor: the one interval in this hook (setInterval, never rAF — it
  // must keep firing while minimized; backgroundThrottling:false protects it).
  // Each tick polls every link's getStats() for inbound-audio packet counts and
  // runs the pure escalation ladder (evaluateHealth): silent stalls the ICE
  // layer never reports → restartIce → relink → give up. Gated on 'connected':
  // during a signaling drop the mesh idles by design (restart/relink need the
  // relay anyway; P2P media itself survives the blip), and the re-welcome
  // rebuilds everything fresh.
  useEffect(() => {
    if (status !== 'connected') return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        const sampled = await Promise.all(
          linksOf(remotePeersRef.current).map(async ([peerId, link]) => {
            try {
              const report = await link.pc.getStats();
              return [peerId, link, sumInboundAudioPackets([...report.values()])] as const;
            } catch {
              // Stats unavailable (pc closing): report the old count = "frozen".
              return [peerId, link, remotePeersRef.current.get(peerId)?.health?.packets ?? 0] as const;
            }
          }),
        );
        if (cancelled) return;
        const now = Date.now();
        for (const [peerId, link, packetsNow] of sampled) {
          const peer = remotePeersRef.current.get(peerId);
          // The link may have been torn down while getStats was in flight.
          if (!peer || peer.link !== link) continue;
          const h = peer.health ?? initialHealth(now);
          const { next, action } = evaluateHealth(h, link.pc.connectionState, packetsNow, now);
          peer.health = next;
          publishHealth(peerId, peer, next.phase);
          if (action === 'restart-ice') link.restartIce();
          else if (action === 'relink') relinkPeer(peerId);
        }
        // Reconciliation backstop: a link whose peer is gone (missed peer-left)
        // closes; a peer left linkless (lost relink offer) gets a fresh link.
        const { peers } = readPresence();
        const { close, create, nextPending } = reconcileMesh(
          linksOf(remotePeersRef.current).map(([peerId]) => peerId),
          peers.map((p) => p.id),
          reconcilePendingRef.current,
          now,
        );
        reconcilePendingRef.current = nextPending;
        for (const id of close) closeLink(id);
        for (const id of create) {
          const peer = peers.find((p) => p.id === id);
          if (!peer) continue;
          recordFor(remotePeersRef.current, id).wants = computeWants(peer.videoSubscriptions, peer.wantsVideo);
          ensureLink(id);
        }
      })();
    }, HEALTH_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [status, publishHealth, relinkPeer, closeLink, ensureLink, computeWants]);

  // Final cleanup on unmount.
  useEffect(() => () => endCall(false), [endCall]);

  return {
    localStream,
    localCameraStream,
    localScreenStream,
    micError,
    cameraEnabled,
    cameraError,
    sharingScreen,
    screenError,
    remote,
    prepareMedia,
    setMicEnabled,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    analyserNode,
    setCameraError,
  };
}
