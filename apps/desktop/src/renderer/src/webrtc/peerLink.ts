import type { PeerId } from '@chickadee/shared';
import { pickCodec, type AudioEncoding, type MeshEncoding, type VideoEncoding } from './encodingParams';
import { tuneOpusSdp } from './sdp';
import type { SdpTuning } from './sdp';

/** Don't fire ICE restarts more often than this (ms) per connection. */
const ICE_RESTART_COOLDOWN_MS = 4000;
/** An offer unanswered this long is sent again: an answer takes well under one health tick (2 s). */
export const OFFER_RESEND_MS = 6000;

/** A handshake half as a link sends and receives it, plain: its owner seals and opens it. */
export type PeerSignal =
  | { type: 'offer' | 'answer'; sdp: RTCSessionDescriptionInit }
  | { type: 'ice-candidate'; candidate: RTCIceCandidateInit };

/**
 * What we send every peer; each link applies it for its own viewer (see
 * setMediaActive). Streams, not tracks: a stream's id is what a viewer groups
 * our tracks by.
 */
export interface Outbound {
  /** The processed mic. */
  mic: MediaStream | null;
  camera: MediaStream | null;
  /** The screen's wire stream, video plus optional audio; its id is what screen-state announces. */
  screen: MediaStream | null;
}

export const NO_OUTBOUND: Outbound = { mic: null, camera: null, screen: null };

export interface PeerLinkOptions {
  /** The remote peer this link talks to. */
  peerId: PeerId;
  /**
   * Politeness for perfect negotiation. Must be the opposite value on each
   * end of the connection (we derive it deterministically from peer ids).
   * Read at each offer collision, so a re-keyed link follows the current session ids.
   */
  polite: () => boolean;
  /** What we send from the start; later changes come through setOutbound. */
  outbound: Outbound;
  /** ICE servers (STUN + TURN) for this connection. */
  iceServers: RTCIceServer[];
  /** Hands a handshake half to the owner, which seals it and sends it to this peer. */
  send: (signal: PeerSignal) => void;
  /** Called whenever the remote stream arrives or changes. */
  onRemoteStream: (stream: MediaStream) => void;
  /** Called on every RTCPeerConnection connection-state transition. */
  onConnectionState: (state: RTCPeerConnectionState) => void;
  /**
   * Returns the current outbound encoding config (bitrate/framerate caps + Opus
   * target). Read lazily so a live quality-setting change is picked up on the
   * next apply without recreating the link. Omit to leave senders untuned.
   */
  getEncoding?: () => MeshEncoding;
}

export interface PeerLink {
  readonly pc: RTCPeerConnection;
  /** Feed an inbound offer/answer/ice-candidate from the remote peer. */
  handleSignal: (signal: PeerSignal) => Promise<void>;
  /**
   * Send what `outbound` holds. Only a kind that changed (the screen: its stream or its tracks) touches its sender:
   * its first track creates it (one renegotiation), a later one replaceTracks,
   * and null stops sending but keeps the m-line.
   */
  setOutbound: (outbound: Outbound) => void;
  /**
   * Gates media WITHOUT renegotiation (glare-free replaceTrack). Mic/voice audio
   * is never gated. Both default to FALSE: video and screen audio are opt-in.
   * Enabling re-applies the current local tracks; disabling stops that sender
   * while keeping the m-line.
   */
  setMediaActive: (active: { video: boolean; screenAudio: boolean }) => void;
  /**
   * Re-apply the current encoding config (from `getEncoding`) to every live
   * sender. Call after a quality setting changes. Both audio and video land
   * without renegotiation; the SDP half of the audio config (channel count, and
   * the cap peers apply to what they send US) rides the next offer/answer.
   */
  applyEncoding: () => void;
  /**
   * Request an in-place ICE restart (cooldown-limited; the re-gather rides the
   * next perfect-negotiation offer). Used by the health monitor when inbound
   * RTP stalls while the pc still claims 'connected'.
   */
  restartIce: () => void;
  /**
   * Send our offer again, the same SDP, once, after it has gone OFFER_RESEND_MS unanswered: the relay is
   * fire-and-forget, and an offer left pending blocks every later negotiation. Called by the health tick, which runs
   * only while signaling is up.
   */
  resendUnansweredOffer: (now: number) => void;
  /** Whether our offer is still unanswered OFFER_RESEND_MS after it went out again: the health tick relinks the pair. */
  offerStuck: (now: number) => boolean;
  /** Tear down the connection and detach all handlers. */
  close: () => void;
}

/**
 * Manages one RTCPeerConnection using the perfect-negotiation pattern
 * (https://w3c.github.io/webrtc-pc/#perfect-negotiation-example). This makes
 * the connection resilient to "glare" (both sides offering at once) and lets
 * future phases renegotiate (adding video / screen share) just by calling
 * addTrack/removeTrack: the pattern handles the rest.
 */
export function createPeerLink(opts: PeerLinkOptions): PeerLink {
  const { peerId, polite, send, onRemoteStream, onConnectionState } = opts;

  const pc = new RTCPeerConnection({ iceServers: opts.iceServers });

  // Perfect-negotiation bookkeeping.
  let makingOffer = false;
  let ignoreOffer = false;
  let isSettingRemoteAnswerPending = false;
  let offeredAt = 0;
  let resentAt = 0;

  // Outgoing senders, created lazily on first use so later changes can replaceTrack.
  let audioSender: RTCRtpSender | null = null;
  let videoSender: RTCRtpSender | null = null;
  let screenVideoSender: RTCRtpSender | null = null;
  let screenAudioSender: RTCRtpSender | null = null;
  let screenTrackIds = '';
  // A viewer groups our tracks by the stream id a sender went out under, which replaceTrack keeps, and
  // plays our voice from the camera's stream, so the mic and camera share the first id either went out under.
  let pairStream: MediaStream | null = null;

  // Per-viewer media gating (see setMediaActive). Default false = opt-in: we send
  // this peer no video/screen-audio until they join us. While inactive, what `out`
  // holds is held (replaceTrack(null)) and applied again when they join. Mic/voice
  // audio is independent and never gated.
  let videoActive = false;
  let screenAudioActive = false;
  let out = NO_OUTBOUND;

  /**
   * Mutates the existing `getParameters()` object IN PLACE (WebRTC forbids
   * changing the encoding count), so it no-ops until the sender has an encoding:
   * hence the re-apply on `connected`. `setParameters` is fire-and-forget;
   * a failure is logged and corrected by the next apply.
   */
  function applyVideoEncoding(sender: RTCRtpSender | null, enc: VideoEncoding | undefined): void {
    if (!sender || !enc) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) return; // not tunable yet
      const e = params.encodings[0];
      e.maxBitrate = enc.maxBitrate; // undefined clears any prior cap
      e.maxFramerate = enc.maxFramerate;
      // Assign both unconditionally: a stage encoding omits them, and skipping one left a
      // promoted thumbnail stuck at its thumbnail size (measured: 427x240 on stage).
      e.scaleResolutionDownBy = enc.scaleResolutionDownBy ?? 1;
      e.scaleResolutionDownTo = enc.scaleResolutionDownTo;
      // VP8 is set explicitly: clearing the codec keeps the last one, so a demoted stage would stay H.264.
      e.codec = pickCodec(params.codecs, enc.codec ?? 'VP8');
      params.degradationPreference = enc.degradationPreference;
      sender.setParameters(params).catch((err: unknown) => console.error(`[peerLink ${peerId}] setParameters failed`, err));
    } catch (err) {
      console.error(`[peerLink ${peerId}] setParameters failed`, err);
    }
  }

  /**
   * Our own send cap. The SDP's `maxaveragebitrate` is a receiver-side field, so
   * ours only caps what peers send US: without this the voice tier bounded
   * download and left upload at the codec default. Needs no renegotiation, so a
   * tier change lands live rather than waiting for the next unrelated offer.
   */
  function applyAudioEncoding(sender: RTCRtpSender | null, enc: AudioEncoding | undefined): void {
    if (!sender || !enc) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) return; // not tunable yet
      params.encodings[0].maxBitrate = enc.maxAverageBitrate;
      sender.setParameters(params).catch((err: unknown) => console.error(`[peerLink ${peerId}] audio setParameters failed`, err));
    } catch (err) {
      console.error(`[peerLink ${peerId}] audio setParameters failed`, err);
    }
  }

  /** The per-m-line Opus tuning for the current encoding (see sdp.ts). */
  function opusTuning(): SdpTuning {
    const enc = opts.getEncoding?.();
    return enc ? { mic: enc.mic, screenAudio: enc.screenAudio } : {};
  }

  /** Re-apply the current encoding to every live sender (video + audio). */
  function reapplyAllEncodings(): void {
    const enc = opts.getEncoding?.();
    if (!enc) return;
    applyVideoEncoding(videoSender, enc.camera);
    applyVideoEncoding(screenVideoSender, enc.screen);
    applyAudioEncoding(audioSender, enc.mic);
    applyAudioEncoding(screenAudioSender, enc.screenAudio);
  }

  pc.onnegotiationneeded = async () => {
    try {
      makingOffer = true;
      const offer = await pc.createOffer();
      offer.sdp = tuneOpusSdp(offer.sdp ?? '', opusTuning());
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        send({ type: 'offer', sdp: pc.localDescription });
        offeredAt = Date.now();
        resentAt = 0;
      }
    } catch (err) {
      console.error(`[peerLink ${peerId}] negotiation failed`, err);
    } finally {
      makingOffer = false;
    }
  };

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      send({ type: 'ice-candidate', candidate: candidate.toJSON() });
    }
  };

  pc.ontrack = ({ streams }) => {
    if (streams[0]) onRemoteStream(streams[0]);
  };

  let lastIceRestart = 0;

  // Re-gather ICE when a connection fails (e.g. network path changed). The
  // restart flag is consumed by the next negotiation, which the existing
  // perfect-negotiation offer path drives; both ends may restart (glare-safe).
  // An offer it sends while signaling is down is lost: resendUnansweredOffer sends it again.
  function maybeRestartIce(): void {
    const now = Date.now();
    if (now - lastIceRestart < ICE_RESTART_COOLDOWN_MS) return;
    lastIceRestart = now;
    try {
      pc.restartIce();
    } catch (err) {
      console.error(`[peerLink ${peerId}] restartIce failed`, err);
    }
  }

  // A new m-line has no codecs until answered, so the codec is picked again here.
  pc.onsignalingstatechange = () => {
    if (pc.signalingState === 'stable') reapplyAllEncodings();
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') maybeRestartIce();
    // Once connected, the senders have real RTP params: (re)apply the bitrate
    // caps now in case the post-addTrack attempt ran before they were tunable.
    if (pc.connectionState === 'connected') reapplyAllEncodings();
    onConnectionState(pc.connectionState);
  };

  /** Apply a track via its sender: create on first use, else replaceTrack. */
  function applyTrack(
    sender: RTCRtpSender | null,
    track: MediaStreamTrack | null,
    stream: MediaStream | null,
  ): RTCRtpSender | null {
    if (sender) void sender.replaceTrack(track);
    else if (track && stream) return pc.addTrack(track, stream);
    return sender;
  }

  /**
   * The first idle audio line in m-line order. addTrack takes the first one CREATED instead, and a line held
   * for the mic before a remote offer lands after that offer's lines (an offer reuses only addTrack's), so
   * the mic would get the screen-audio tuning of a later line (measured by the WebRTC probe).
   */
  function firstIdleAudioLine(): RTCRtpTransceiver | undefined {
    const mids = [...(pc.localDescription?.sdp ?? '').matchAll(/^a=mid:(\S+)/gm)].map((m) => m[1]);
    return pc
      .getTransceivers()
      .filter((t) => t.mid && t.receiver.track.kind === 'audio' && !t.sender.track && t.sender !== screenAudioSender && t.currentDirection !== 'stopped')
      .sort((a, b) => mids.indexOf(a.mid!) - mids.indexOf(b.mid!))[0];
  }

  function sendMic(): void {
    const track = out.mic?.getAudioTracks()[0] ?? null;
    const stream = (pairStream ??= out.mic ?? out.camera);
    const line = !audioSender && track && stream ? firstIdleAudioLine() : undefined;
    if (line) {
      line.direction = 'sendrecv';
      line.sender.setStreams(stream!);
      void line.sender.replaceTrack(track);
      audioSender = line.sender;
    } else audioSender = applyTrack(audioSender, track, stream);
    applyAudioEncoding(audioSender, opts.getEncoding?.()?.mic);
  }

  function sendCamera(): void {
    const track = videoActive ? (out.camera?.getVideoTracks()[0] ?? null) : null;
    videoSender = applyTrack(videoSender, track, (pairStream ??= out.mic ?? out.camera));
    applyVideoEncoding(videoSender, opts.getEncoding?.()?.camera);
  }

  function sendScreenAudio(): void {
    const track = screenAudioActive ? (out.screen?.getAudioTracks()[0] ?? null) : null;
    if (screenAudioSender) void screenAudioSender.replaceTrack(track);
    else if (track && out.screen) {
      // The mic's line must stay the first audio m-line (sdp.ts): with no mic sender yet, hold an idle
      // audio line for it, and give the share a fresh transceiver, since addTrack would reuse that idle line.
      if (!audioSender && !pc.getTransceivers().some((t) => t.receiver.track.kind === 'audio' && !t.sender.track)) {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }
      screenAudioSender = pc.addTransceiver(track, { direction: 'sendrecv', streams: [out.screen] }).sender;
    }
    applyAudioEncoding(screenAudioSender, opts.getEncoding?.()?.screenAudio);
  }

  function sendScreenVideo(): void {
    const track = videoActive ? (out.screen?.getVideoTracks()[0] ?? null) : null;
    screenVideoSender = applyTrack(screenVideoSender, track, out.screen);
    applyVideoEncoding(screenVideoSender, opts.getEncoding?.()?.screen);
  }

  function setOutbound(next: Outbound): void {
    const prev = out;
    out = next;
    if (next.mic !== prev.mic) sendMic();
    if (next.camera !== prev.camera) sendCamera();
    const ids = next.screen?.getTracks().map((t) => t.id).join() ?? '';
    if (next.screen !== prev.screen || ids !== screenTrackIds) {
      screenTrackIds = ids;
      sendScreenAudio();
      sendScreenVideo();
    }
  }

  function setMediaActive(active: { video: boolean; screenAudio: boolean }): void {
    if (active.screenAudio !== screenAudioActive) {
      screenAudioActive = active.screenAudio;
      sendScreenAudio();
    }
    if (active.video !== videoActive) {
      videoActive = active.video;
      sendCamera();
      sendScreenVideo();
    }
  }

  // Video and screen are held until the viewer opts in (setMediaActive), so the mic's
  // sender comes first: it must be the first Opus m-line (see sdp.ts). Adding a
  // track triggers onnegotiationneeded → the initial offer.
  setOutbound(opts.outbound);

  async function handleSignal(signal: PeerSignal): Promise<void> {
    try {
      if (signal.type === 'ice-candidate') {
        try {
          await pc.addIceCandidate(signal.candidate);
        } catch (err) {
          // Candidates that arrive while we're ignoring an offer are expected.
          if (!ignoreOffer) throw err;
        }
        return;
      }

      const description = signal.sdp;
      const readyForOffer =
        !makingOffer && (pc.signalingState === 'stable' || isSettingRemoteAnswerPending);
      const offerCollision = description.type === 'offer' && !readyForOffer;

      ignoreOffer = !polite() && offerCollision;
      if (ignoreOffer) return; // impolite peer keeps its own offer

      isSettingRemoteAnswerPending = description.type === 'answer';
      await pc.setRemoteDescription(description);
      isSettingRemoteAnswerPending = false;

      if (description.type === 'offer') {
        const answer = await pc.createAnswer();
        answer.sdp = tuneOpusSdp(answer.sdp ?? '', opusTuning());
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          send({ type: 'answer', sdp: pc.localDescription });
        }
      }
    } catch (err) {
      console.error(`[peerLink ${peerId}] handleSignal failed`, err);
    }
  }

  const pendingOffer = (): RTCSessionDescription | null => (!makingOffer && pc.signalingState === 'have-local-offer' ? pc.localDescription : null);

  // Never a rollback: a peer that applied the offer and lost only its answer refuses a fresh offer's m-line order.
  function resendUnansweredOffer(now: number): void {
    const offer = pendingOffer();
    if (!offer || resentAt || now - offeredAt < OFFER_RESEND_MS) return;
    resentAt = now;
    send({ type: 'offer', sdp: offer });
  }

  const offerStuck = (now: number): boolean => !!pendingOffer() && resentAt > 0 && now - resentAt >= OFFER_RESEND_MS;

  function close(): void {
    pc.onnegotiationneeded = null;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.onsignalingstatechange = null;
    pc.close();
  }

  return { pc, handleSignal, setOutbound, setMediaActive, applyEncoding: reapplyAllEncodings, restartIce: maybeRestartIce, resendUnansweredOffer, offerStuck, close };
}
