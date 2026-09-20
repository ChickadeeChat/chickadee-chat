import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PeerId } from '@chickadee/shared';
import { createPeerLink, type PeerLink } from '../webrtc/peerLink';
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
  reconcileMesh,
  sumInboundAudioPackets,
  type HealthPhase,
  type HealthUi,
  type LinkHealth,
} from '../webrtc/connectionHealthPolicy';
import { useAutoClearError } from './useAutoClearError';
import { useScreenCapture } from './useScreenCapture';
import { useLocalMedia } from './useLocalMedia';

export interface RemoteMedia {
  cameraStream: MediaStream | null;
  /**
   * Camera video shares the mic stream's msid, so a gated video track arriving
   * after "Watch" lands in the SAME MediaStream object: `cameraStream` keeps a
   * stable reference (the audio graph must not rebuild) while this scalar flips
   * null -> trackId so the tile knows to re-bind its <video>.
   */
  cameraVideoId: string | null;
  screenStream: MediaStream | null;
  connectionState: RTCPeerConnectionState;
  /** Stats-derived: connectionState can claim 'connected' while RTP is dead. */
  health: HealthUi;
}

export interface PeerMesh {
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  /** True when the mic is live (not muted). False in listen-only mode. */
  micEnabled: boolean;
  /** Set when we couldn't get a mic (listen-only fallback). */
  micError: string | null;
  cameraEnabled: boolean;
  cameraError: string | null;
  sharingScreen: boolean;
  screenError: string | null;
  remote: Record<PeerId, RemoteMedia>;
  /** Start acquiring the mic early (called on Join so the prompt shows promptly). */
  prepareMedia: () => void;
  toggleMic: () => void;
  setMicEnabled: (on: boolean) => void;
  setNoiseSuppression: (on: boolean) => void;
  setEchoCancellation: (on: boolean) => void;
  setAutoGainControl: (on: boolean) => void;
  /** Switch the mic input device, re-acquiring the stream and swapping senders. */
  setInputDevice: (deviceId: string) => void;
  toggleCamera: () => void;
  startScreenShare: (sourceId: string, withAudio: boolean) => void;
  stopScreenShare: () => void;
  analyserNode: AnalyserNode | null;
  teardown: () => void;
  setCameraError: (error: string | null) => void;
}

const TERMINAL_STATUSES = new Set(['idle', 'closed', 'error']);

/** This client's own profile fields, mirrored to peers on join and on reconnect. */
export interface LocalIdentity {
  /** Stable across reconnects; decides whether a viewer's subscription set includes us. */
  userId: string;
  avatarDataUrl: string | null;
  voicePreference: string;
  accentColor: string;
}

/** The imperative WebRTC objects live in refs; only render-relevant snapshots reach React state. */
export interface PeerMeshOptions {
  iceServers: RTCIceServer[];
  /** Capture + encoding settings; may be a fresh object each render (see mediaSettingsSignature). */
  media: MediaSettings;
  identity: LocalIdentity;
  onHealthChange?: (peerId: PeerId, health: HealthUi) => void;
  /**
   * Notified when a previously-selected input device turned out to be gone
   * (unplugged, OS default-device swap) and the mic fell back to the system
   * default — lets the caller clear the now-stale persisted deviceId.
   */
  onInputDeviceStale?: () => void;
  /** The camera twin of `onInputDeviceStale`. */
  onCameraDeviceStale?: () => void;
}

/** The imperative WebRTC objects live in refs; only render-relevant snapshots reach React state. */
export function usePeerMesh(signaling: Signaling, options: PeerMeshOptions): PeerMesh {
  const { subscribe, send, status, peers } = signaling;

  const { iceServers, media, identity, onHealthChange, onInputDeviceStale, onCameraDeviceStale } = options;

  const onHealthChangeRef = useRef(onHealthChange);
  onHealthChangeRef.current = onHealthChange;
  const onInputDeviceStaleRef = useRef(onInputDeviceStale);
  onInputDeviceStaleRef.current = onInputDeviceStale;
  const onCameraDeviceStaleRef = useRef(onCameraDeviceStale);
  onCameraDeviceStaleRef.current = onCameraDeviceStale;

  // Presence mirror for the health monitor's reconciliation backstop (the
  // stable tick callback must read the latest roster without re-subscribing).
  const peersRef = useRef(peers);
  peersRef.current = peers;

  // Kept in a ref so the stable ensureLink callback always sees the latest set.
  const iceServersRef = useRef(iceServers);
  iceServersRef.current = iceServers;

  // Memoised HERE rather than by the caller, so passing a fresh object literal
  // every render is safe: keyed on a value signature, a re-render that changes
  // nothing cannot re-acquire the mic or renegotiate.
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

  // Our stable userId plus the profile fields peers mirror. In a ref so the
  // stable message handler/ensureLink always read the latest values.
  const identityRef = useRef(identity);
  identityRef.current = identity;

  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraError, setCameraError] = useAutoClearError();
  const [remote, setRemote] = useState<Record<PeerId, RemoteMedia>>({});

  const linksRef = useRef<Map<PeerId, PeerLink>>(new Map());
  const selfIdRef = useRef<PeerId | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const cameraEnabledRef = useRef(false);
  /** peerId -> the MediaStream id that peer is using for its screen share. */
  const screenIdsRef = useRef<Map<PeerId, string>>(new Map());
  /**
   * peerId -> every stream id that peer has EVER announced as a screen share,
   * kept after they stop. Stopping only replaceTrack(null)s the sender and never
   * renegotiates, so the receiver's `ontrack` never refires and the frozen
   * stream sits in `remoteStreamsRef` forever. Without this, classifyPeerStreams
   * falls back to "last non-screen id wins" and can mistake that stale stream for
   * the peer's mic stream — cutting off their VOICE until they reshare.
   */
  const knownScreenIdsRef = useRef<Map<PeerId, Set<string>>>(new Map());
  /**
   * peerId -> what media that peer wants from us, derived from their opt-in
   * state (videoSubscriptions + wantsVideo) against our own userId. Defaults to
   * nothing until they join us (opt-in). Consulted at link creation + on change.
   */
  const peerMediaWantsRef = useRef<Map<PeerId, { video: boolean; screenAudio: boolean }>>(new Map());
  /** peerId -> (streamId -> received MediaStream), to (re)classify on demand. */
  const remoteStreamsRef = useRef<Map<PeerId, Map<string, MediaStream>>>(new Map());
  /** peerId -> health-reducer state for the monitor tick (survives relinks so
   * the escalation ladder's attempt count can't reset by relinking). */
  const healthRef = useRef<Map<PeerId, LinkHealth>>(new Map());
  /** Last UI signal published per peer, so the 2s tick only patches React state
   * on actual transitions. */
  const lastHealthUiRef = useRef<Map<PeerId, HealthUi>>(new Map());
  /** Pending link↔presence mismatches for reconcileMesh (first-seen stamps). */
  const reconcilePendingRef = useRef<Record<string, number>>({});
  const disposedRef = useRef(false);

  const {
    sharingScreen,
    localScreenStream,
    screenError,
    sharingScreenRef,
    screenWireStreamRef,
    startScreenShare,
    stopScreenShare,
    resetScreenState,
  } = useScreenCapture({ linksRef, profileRef, disposedRef, send });

  const {
    localStream,
    micEnabled,
    micError,
    analyserNode,
    localStreamRef,
    ensureLocalStream,
    prepareMedia,
    toggleMic,
    setMicEnabled,
    setNoiseSuppression,
    setEchoCancellation,
    setAutoGainControl,
    setInputDevice,
    resetLocalMedia,
  } = useLocalMedia({
    linksRef,
    profileRef,
    videoTrackRef,
    micVolume: profile.micVolume,
    disposedRef,
    onInputDeviceStaleRef,
  });
  // teardown is a stable [] callback, so it reaches the current reset through a ref.
  const resetLocalMediaRef = useRef(resetLocalMedia);
  resetLocalMediaRef.current = resetLocalMedia;
  // teardown is a stable [] callback, so it reaches the current reset through a ref.
  const resetScreenStateRef = useRef(resetScreenState);
  resetScreenStateRef.current = resetScreenState;


  // Re-apply video bitrate/framerate caps to every live sender when the quality
  // tier / capture resolution/framerate changes, OR when our stage role or the
  // number of stage watchers changes (both shift the effective caps: stage vs
  // thumbnail role, and the adaptive per-viewer budget). encodingRef already holds
  // the fresh config; this pushes it to existing senders without renegotiation.
  useEffect(() => {
    for (const link of linksRef.current.values()) link.applyEncoding();
  }, [encodingKey]);


  const patchRemote = useCallback((peerId: PeerId, patch: Partial<RemoteMedia>) => {
    setRemote((prev) => {
      const current = prev[peerId] ?? {
        cameraStream: null,
        cameraVideoId: null,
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
    (peerId: PeerId) => {
      const streams = remoteStreamsRef.current.get(peerId);
      const screenId = screenIdsRef.current.get(peerId);
      const knownScreenIds = knownScreenIdsRef.current.get(peerId);
      // Exclude any id that was ever this peer's screen share but isn't the
      // CURRENT one — a stopped share's now-silent stream must never be
      // eligible for the camera/voice slot (see knownScreenIdsRef above).
      const candidateIds = streams
        ? [...streams.keys()].filter((id) => id === screenId || !knownScreenIds?.has(id))
        : [];
      // Classify by id (pure, unit-tested), then look the MediaStream objects back
      // up. Keep the raw MediaStream reference stable: the per-peer audio graph
      // (ParticipantTile) sources from cameraStream and must not rebuild when a
      // gated video track is later added to the same object. The video tile re-binds
      // off the cameraVideoId scalar below instead of a new ref.
      const { cameraStreamId, screenStreamId } = classifyPeerStreams(candidateIds, screenId);
      const cameraStream = (cameraStreamId && streams?.get(cameraStreamId)) || null;
      const screenStream = (screenStreamId && streams?.get(screenStreamId)) || null;
      const cameraVideoId = cameraStream?.getVideoTracks()[0]?.id ?? null;
      patchRemote(peerId, { cameraStream, cameraVideoId, screenStream });
    },
    [patchRemote],
  );

  const recordRemoteStream = useCallback(
    (peerId: PeerId, stream: MediaStream) => {
      let byId = remoteStreamsRef.current.get(peerId);
      if (!byId) {
        byId = new Map();
        remoteStreamsRef.current.set(peerId, byId);
      }
      byId.set(stream.id, stream);
      recomputeRemote(peerId);
    },
    [recomputeRemote],
  );

  // What a viewer wants from us, derived from their opt-in state against our
  // own userId: screen audio while they're subscribed to us; video while
  // subscribed AND rendering (not docked). Camera + screen video move together.
  const computeWants = useCallback(
    (subscriptions: string[] | undefined, wantsVideo: boolean): { video: boolean; screenAudio: boolean } =>
      deriveWants(subscriptions, wantsVideo, identityRef.current.userId),
    [],
  );

  const ensureLink = useCallback(
    (peerId: PeerId): PeerLink => {
      const existing = linksRef.current.get(peerId);
      if (existing) return existing;

      // Deterministic, symmetric-opposite politeness so both ends agree.
      const selfId = selfIdRef.current;
      const polite = selfId != null ? selfId < peerId : true;

      const link = createPeerLink({
        peerId,
        polite,
        localStream: localStreamRef.current,
        iceServers: iceServersRef.current,
        send,
        onRemoteStream: (stream) => recordRemoteStream(peerId, stream),
        onConnectionState: (connectionState) => patchRemote(peerId, { connectionState }),
        getEncoding: () => profileRef.current.encoding,
      });

      linksRef.current.set(peerId, link);
      patchRemote(peerId, { connectionState: link.pc.connectionState });
      // Seed the health entry only when absent: a relink carries the previous
      // entry (and its attempt count) forward so the ladder can't loop forever.
      if (!healthRef.current.has(peerId)) healthRef.current.set(peerId, initialHealth(Date.now()));

      // Apply this peer's current media wants (what they've opted into) before
      // applying tracks, so a peer already subscribed to us gets the first frame
      // while everyone else stays held by the opt-in (false) defaults.
      const wants = peerMediaWantsRef.current.get(peerId);
      if (wants) link.setMediaActive(wants);

      // A peer joining while our camera is already on should receive video.
      const videoTrack = videoTrackRef.current;
      const stream = localStreamRef.current;
      if (cameraEnabledRef.current && videoTrack && stream) {
        link.setLocalVideoTrack(videoTrack, stream);
      }
      // ...and our ongoing screen share, if any (the stable wire stream).
      if (sharingScreenRef.current && screenWireStreamRef.current) {
        link.setLocalScreenStream(screenWireStreamRef.current);
      }
      return link;
    },
    [send, patchRemote, recordRemoteStream],
  );

  const closeLink = useCallback((peerId: PeerId) => {
    const link = linksRef.current.get(peerId);
    if (link) {
      link.close();
      linksRef.current.delete(peerId);
    }
    remoteStreamsRef.current.delete(peerId);
    screenIdsRef.current.delete(peerId);
    knownScreenIdsRef.current.delete(peerId);
    healthRef.current.delete(peerId);
    lastHealthUiRef.current.delete(peerId);
    setRemote((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  /**
   * Scoped teardown of ONE link for a rebuild, keeping the peer's announced
   * state (screenIdsRef — their share is still live; peerMediaWantsRef — their
   * opt-ins still hold; healthRef — the ladder's attempt count must survive).
   * The old pc's streams are dead, so the remote snapshot resets to let the
   * fresh pc's ontrack repopulate it.
   */
  const dropLinkForRebuild = useCallback(
    (peerId: PeerId) => {
      const link = linksRef.current.get(peerId);
      if (link) {
        link.close();
        linksRef.current.delete(peerId);
      }
      remoteStreamsRef.current.delete(peerId);
      patchRemote(peerId, {
        cameraStream: null,
        cameraVideoId: null,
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
      // No health/baseline reset here: the reducer's relink transition already
      // returned the reset state (packets 0, fresh lastAdvanceAt) and the tick
      // stored it in healthRef BEFORE dispatching this action. Only the
      // RECEIVER's `case 'relink'` handler resets manually — it never runs the
      // reducer transition.
      dropLinkForRebuild(peerId);
      send({ type: 'relink', to: peerId });
      ensureLink(peerId);
    },
    [dropLinkForRebuild, send, ensureLink],
  );

  /** Push a health transition into the remote snapshot (only on change — the
   * monitor ticks every 2s and must not re-render tiles per tick). */
  const publishHealth = useCallback(
    (peerId: PeerId, phase: HealthPhase) => {
      const ui = deriveHealthUi(phase);
      if ((lastHealthUiRef.current.get(peerId) ?? 'ok') === ui) return;
      lastHealthUiRef.current.set(peerId, ui);
      patchRemote(peerId, { health: ui });
      onHealthChangeRef.current?.(peerId, ui);
    },
    [patchRemote],
  );

  const teardown = useCallback(() => {
    disposedRef.current = true;
    for (const link of linksRef.current.values()) link.close();
    linksRef.current.clear();
    resetLocalMediaRef.current();
    resetScreenStateRef.current();

    selfIdRef.current = null;
    videoTrackRef.current = null;
    cameraEnabledRef.current = false;
    screenIdsRef.current.clear();
    knownScreenIdsRef.current.clear();
    peerMediaWantsRef.current.clear();
    remoteStreamsRef.current.clear();
    healthRef.current.clear();
    lastHealthUiRef.current.clear();
    reconcilePendingRef.current = {};
    setRemote({});
    setCameraEnabled(false);
    setCameraError(null);
  }, []);


  /** The id the live camera was ACTUALLY opened with, '' after a stale-device fallback. */
  const openedCameraDeviceIdRef = useRef('');

  // Mirrors useLocalMedia's acquireMicStream: one retry against the default
  // device when the pinned one turns out to be gone, telling the caller so the
  // persisted id is cleared rather than re-pinned on every attempt.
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
      onCameraDeviceStaleRef.current?.();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: profileRef.current.cameraConstraintsFor(''),
      });
      openedCameraDeviceIdRef.current = '';
      return stream;
    }
  }, []);

  const stopCamera = useCallback(() => {
    const videoTrack = videoTrackRef.current;
    for (const link of linksRef.current.values()) {
      if (localStreamRef.current) link.setLocalVideoTrack(null, localStreamRef.current);
    }
    if (videoTrack) {
      videoTrack.stop();
      localStreamRef.current?.removeTrack(videoTrack);
    }
    videoTrackRef.current = null;
    cameraEnabledRef.current = false;
    setCameraEnabled(false);
    send({ type: 'cam-state', on: false });
  }, [send]);

  const toggleCamera = useCallback(() => {
    if (cameraEnabledRef.current) {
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

        // Need the audio stream to group the track onto; ensure it exists.
        const base = (await ensureLocalStream()) ?? localStreamRef.current;
        if (disposedRef.current || !base) {
          videoTrack.stop();
          return;
        }

        videoTrackRef.current = videoTrack;
        cameraEnabledRef.current = true;
        base.addTrack(videoTrack);
        for (const link of linksRef.current.values()) link.setLocalVideoTrack(videoTrack, base);
        // Auto-disable if the camera is unplugged or revoked.
        videoTrack.onended = () => stopCamera();

        setCameraEnabled(true);
        send({ type: 'cam-state', on: true });
      } catch (err) {
        console.error('camera getUserMedia failed', err);
        setCameraError('Could not start the camera.');
      }
    })();
  }, [send, ensureLocalStream, stopCamera, acquireCameraStream]);

  // A camera pick while the camera is live restarts it — stop + start, not a
  // hot-swap: unlike the mic there is no audio graph to rebuild and no sender
  // that must not drop, so a brief black frame is the whole cost. Compared
  // against the id ACTUALLY opened rather than the previous setting, so the
  // stale-device fallback (which re-derives to '' and then persists '') can't
  // trigger a second, pointless restart on an already-degraded path.
  useEffect(() => {
    if (!cameraEnabledRef.current) return;
    if (openedCameraDeviceIdRef.current === profile.cameraDeviceId) return;
    stopCamera();
    toggleCamera();
  }, [profile.cameraDeviceId, stopCamera, toggleCamera]);


  // After a reconnect the server reset our peer to defaults; re-broadcast any
  // non-default local state so others' tiles reflect reality.
  const reannounceLocalState = useCallback(() => {
    // mic-state (mute intent) is re-announced by App.tsx's broadcast effect (keyed
    // on signaling.status), so it isn't sent here.
    if (cameraEnabledRef.current) send({ type: 'cam-state', on: true });
    if (sharingScreenRef.current && screenWireStreamRef.current) {
      send({ type: 'screen-state', streamId: screenWireStreamRef.current.id });
    }
    // Re-broadcast avatar so the server's fresh peer record reflects the current avatar.
    send({ type: 'avatar-state', avatarDataUrl: identityRef.current.avatarDataUrl });
    // Re-broadcast voice preference so peers read our chat aloud in the right voice after reconnect.
    send({ type: 'voice-state', voicePreference: identityRef.current.voicePreference });
    // Re-broadcast accent color so the server's fresh peer record reflects the chosen color.
    send({ type: 'accent-state', accentColor: identityRef.current.accentColor });
  }, [send]);

  // React to signaling messages: set up / tear down links and route negotiation.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      switch (msg.type) {
        case 'welcome': {
          // Every welcome rebuilds every link (local media streams are kept): a
          // new room holds other peers, and after a reconnect peers tore down
          // their links to our old id. Only a NEW id means a new socket and a
          // Peer the server rebuilt from the join; a room join, switch or leave
          // keeps our id and our Peer, which the new room learns from peer-joined.
          const isReconnect = selfIdRef.current !== null && selfIdRef.current !== msg.selfId;
          selfIdRef.current = msg.selfId;
          for (const link of linksRef.current.values()) link.close();
          linksRef.current.clear();
          remoteStreamsRef.current.clear();
          screenIdsRef.current.clear();
          knownScreenIdsRef.current.clear();
          healthRef.current.clear();
          lastHealthUiRef.current.clear();
          reconcilePendingRef.current = {};
          setRemote({});
          peerMediaWantsRef.current.clear();
          for (const peer of msg.peers) {
            if (peer.screenStreamId) {
              screenIdsRef.current.set(peer.id, peer.screenStreamId);
              knownScreenIdsRef.current.set(peer.id, new Set([peer.screenStreamId]));
            }
            // Seed before ensureLink so a peer already subscribed to us (e.g. across
            // our own reconnect) receives the first frame, and nobody else does.
            peerMediaWantsRef.current.set(peer.id, computeWants(peer.videoSubscriptions, peer.wantsVideo));
          }
          void (async () => {
            await ensureLocalStream();
            for (const peer of msg.peers) ensureLink(peer.id);
            // The server reset our peer to defaults; re-tell the room our state.
            if (isReconnect) reannounceLocalState();
          })();
          break;
        }
        case 'peer-joined':
          // Seed before ensureLink with whatever this peer has already opted into.
          peerMediaWantsRef.current.set(
            msg.peer.id,
            computeWants(msg.peer.videoSubscriptions, msg.peer.wantsVideo),
          );
          ensureLink(msg.peer.id);
          break;
        case 'peer-left':
          peerMediaWantsRef.current.delete(msg.peerId);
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
          // recreates the link. Reset the packet baseline: the fresh pc's
          // counters restart at zero, and against the old baseline the monitor
          // would misread flowing packets as a stall. If the offer got lost
          // too, the reconcile backstop recreates the link from our side.
          dropLinkForRebuild(msg.from);
          const h = healthRef.current.get(msg.from);
          if (h) {
            // createdAt resets too: the pair build starts anew, so the
            // connect-timeout clock must not count the old link's lifetime.
            healthRef.current.set(msg.from, {
              ...h,
              packets: 0,
              lastAdvanceAt: Date.now(),
              degradedAt: null,
              createdAt: Date.now(),
            });
          }
          break;
        }
        case 'screen-state':
          if (msg.streamId) {
            screenIdsRef.current.set(msg.from, msg.streamId);
            let known = knownScreenIdsRef.current.get(msg.from);
            if (!known) {
              known = new Set();
              knownScreenIdsRef.current.set(msg.from, known);
            }
            known.add(msg.streamId);
          } else {
            screenIdsRef.current.delete(msg.from);
          }
          recomputeRemote(msg.from);
          break;
        case 'sink-state': {
          // A peer changed who they've joined and/or their dock state: recompute
          // what they want from us and apply it to just their link. Mic/voice is
          // never affected (separate sender).
          const wants = computeWants(msg.subscriptions, msg.wantsVideo);
          peerMediaWantsRef.current.set(msg.from, wants);
          linksRef.current.get(msg.from)?.setMediaActive(wants);
          break;
        }
      }
    };
    return subscribe(handle);
  }, [subscribe, ensureLocalStream, ensureLink, closeLink, dropLinkForRebuild, recomputeRemote, reannounceLocalState, computeWants]);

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
          [...linksRef.current.entries()].map(async ([peerId, link]) => {
            try {
              const report = await link.pc.getStats();
              return [peerId, link, sumInboundAudioPackets([...report.values()])] as const;
            } catch {
              // Stats unavailable (pc closing): report the old count = "frozen".
              return [peerId, link, healthRef.current.get(peerId)?.packets ?? 0] as const;
            }
          }),
        );
        if (cancelled) return;
        const now = Date.now();
        for (const [peerId, link, packetsNow] of sampled) {
          // The link may have been torn down while getStats was in flight.
          if (linksRef.current.get(peerId) !== link) continue;
          const h = healthRef.current.get(peerId) ?? initialHealth(now);
          const { next, action } = evaluateHealth(h, link.pc.connectionState, packetsNow, now);
          healthRef.current.set(peerId, next);
          publishHealth(peerId, next.phase);
          if (action === 'restart-ice') link.restartIce();
          else if (action === 'relink') relinkPeer(peerId);
        }
        // Reconciliation backstop: a link whose peer is gone (missed peer-left)
        // closes; a peer left linkless (lost relink offer) gets a fresh link.
        const { close, create, nextPending } = reconcileMesh(
          [...linksRef.current.keys()],
          peersRef.current.map((p) => p.id),
          reconcilePendingRef.current,
          now,
        );
        reconcilePendingRef.current = nextPending;
        for (const id of close) closeLink(id);
        for (const id of create) {
          const peer = peersRef.current.find((p) => p.id === id);
          if (!peer) continue;
          peerMediaWantsRef.current.set(id, computeWants(peer.videoSubscriptions, peer.wantsVideo));
          ensureLink(id);
        }
      })();
    }, HEALTH_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [status, publishHealth, relinkPeer, closeLink, ensureLink, computeWants]);

  // Tear everything down when the call ends (leave / disconnect / error).
  useEffect(() => {
    if (TERMINAL_STATUSES.has(status)) teardown();
  }, [status, teardown]);

  // Final cleanup on unmount.
  useEffect(() => teardown, [teardown]);

  return {
    localStream,
    localScreenStream,
    micEnabled,
    micError,
    cameraEnabled,
    cameraError,
    sharingScreen,
    screenError,
    remote,
    prepareMedia,
    toggleMic,
    setMicEnabled,
    setNoiseSuppression,
    setEchoCancellation,
    setAutoGainControl,
    setInputDevice,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    analyserNode,
    teardown,
    setCameraError,
  };
}
