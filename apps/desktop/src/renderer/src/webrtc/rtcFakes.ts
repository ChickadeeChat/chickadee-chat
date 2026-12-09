import type { BridgeStub } from '../lib/bridgeStub';
import { vi } from 'vitest';

/**
 * Minimal stand-ins for the WebRTC objects the link modules construct directly.
 * Imported only by tests, so nothing here reaches the app bundle.
 *
 * They are deliberately shallow: enough surface for the link code to run, with
 * the events left for a test to fire, so what is being asserted is the link's
 * own state machine rather than a simulated browser.
 */

export class FakeDataChannel {
  binaryType = 'blob';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  readyState: RTCDataChannelState = 'connecting';
  /** Everything send() was given, in order: strings are control frames. */
  readonly sent: (string | ArrayBuffer)[] = [];
  /** Set when send() should throw, to exercise the best-effort paths. */
  throwOnSend: Error | null = null;

  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onbufferedamountlow: (() => void) | null = null;

  constructor(public readonly label: string) {}

  send(data: string | ArrayBuffer): void {
    if (this.throwOnSend) throw this.throwOnSend;
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 'closed';
  }

  /** Control frames the link sent, parsed. */
  controls(): Record<string, unknown>[] {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as Record<string, unknown>);
  }

  open(): void {
    this.readyState = 'open';
    this.onopen?.();
  }
  deliver(data: unknown): void {
    this.onmessage?.({ data });
  }
  /** Deliver a JSON control frame the way the wire would. */
  deliverControl(msg: Record<string, unknown>): void {
    this.deliver(JSON.stringify(msg));
  }
  drain(): void {
    this.bufferedAmount = 0;
    this.onbufferedamountlow?.();
  }
}

export class FakeRtpSender {
  /** Set once a track was attached: addTrack reuses only a sender that never sent. */
  used: boolean;
  parameters: RTCRtpSendParameters = { encodings: [{}], codecs: [] } as unknown as RTCRtpSendParameters;

  /** `streams` are what addTrack was given: their ids are the msid a receiver groups tracks by. A trackless line is audio: an offer's mic line or a reserved one. */
  constructor(public track: MediaStreamTrack | null, public streams: MediaStream[] = [], public kind: string = track?.kind ?? 'audio') {
    this.used = track !== null;
  }

  async replaceTrack(track: MediaStreamTrack | null): Promise<void> {
    this.track = track;
    if (track) this.used = true;
  }
  getParameters(): RTCRtpSendParameters {
    return this.parameters;
  }
  async setParameters(parameters: RTCRtpSendParameters): Promise<void> {
    this.parameters = parameters;
  }
}

export class FakePeerConnection {
  static instances: FakePeerConnection[] = [];

  connectionState: RTCPeerConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  readonly channels: FakeDataChannel[] = [];
  readonly senders: FakeRtpSender[] = [];
  readonly addedCandidates: RTCIceCandidateInit[] = [];
  closed = false;
  restartIceCalls = 0;

  onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  onsignalingstatechange: (() => void) | null = null;
  ondatachannel: ((ev: { channel: FakeDataChannel }) => void) | null = null;
  ontrack: ((ev: unknown) => void) | null = null;

  constructor(public readonly config?: RTCConfiguration) {
    FakePeerConnection.instances.push(this);
  }

  createDataChannel(label: string): FakeDataChannel {
    const dc = new FakeDataChannel(label);
    this.channels.push(dc);
    return dc;
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'fake-offer' };
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'fake-answer' };
  }
  async setLocalDescription(desc?: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc ?? { type: 'offer', sdp: 'fake-offer' };
    this.signalingState = this.localDescription.type === 'offer' ? 'have-local-offer' : 'stable';
    this.onsignalingstatechange?.();
  }
  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
    this.onsignalingstatechange?.();
    // The offer's mic line becomes a receive-only transceiver: a sender with no track.
    if (desc.type === 'offer' && this.senders.length === 0) this.senders.push(new FakeRtpSender(null));
  }
  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(c);
  }
  addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): FakeRtpSender {
    const idle = this.senders.find((s) => !s.used && s.kind === track.kind);
    if (idle) {
      idle.track = track;
      idle.streams = streams;
      idle.used = true;
      return idle;
    }
    const sender = new FakeRtpSender(track, streams);
    this.senders.push(sender);
    return sender;
  }
  /** Always a new line: unlike addTrack, it never reuses one. */
  addTransceiver(trackOrKind: MediaStreamTrack | string, init: { streams?: MediaStream[] } = {}) {
    const track = typeof trackOrKind === 'string' ? null : trackOrKind;
    const sender = new FakeRtpSender(track, init.streams, typeof trackOrKind === 'string' ? trackOrKind : trackOrKind.kind);
    this.senders.push(sender);
    return { sender, receiver: { track: { kind: sender.kind } } };
  }
  getTransceivers() {
    return this.senders.map((sender) => ({ sender, receiver: { track: { kind: sender.kind } } }));
  }
  getSenders(): FakeRtpSender[] {
    return this.senders;
  }
  restartIce(): void {
    this.restartIceCalls += 1;
  }
  /**
   * Inbound audio packets this connection reports. The health monitor treats a
   * frozen count as transport death, so a test drives a stall by leaving this
   * alone across ticks rather than by faking a connection state.
   */
  inboundAudioPackets = 0;
  /** Extra stats entries getStats() returns, each under its own `id`. */
  extraStats: Record<string, unknown>[] = [];
  async getStats(): Promise<Map<string, unknown>> {
    return new Map<string, unknown>([
      ['inbound-audio', { type: 'inbound-rtp', kind: 'audio', packetsReceived: this.inboundAudioPackets }],
      ...this.extraStats.map((e) => [e.id as string, e] as const),
    ]);
  }
  close(): void {
    this.closed = true;
    this.connectionState = 'closed';
  }

  /** Drive the connection-state watch. */
  setConnectionState(state: RTCPeerConnectionState): void {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

/** jsdom has no MediaStream; the mesh builds the screen's wire stream with `new MediaStream()`. */
export class FakeMediaStream {
  static made = 0;
  readonly id = `stream-${(FakeMediaStream.made += 1)}`;
  private tracks: Set<MediaStreamTrack>;
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = new Set(tracks);
  }
  getTracks = (): MediaStreamTrack[] => [...this.tracks];
  getVideoTracks = (): MediaStreamTrack[] => this.getTracks().filter((t) => t.kind === 'video');
  getAudioTracks = (): MediaStreamTrack[] => this.getTracks().filter((t) => t.kind === 'audio');
  addTrack = (t: MediaStreamTrack): void => void this.tracks.add(t);
  removeTrack = (t: MediaStreamTrack): void => void this.tracks.delete(t);
}

/** Install the fakes as globals; returns a restore function. */
export function installRtcFakes(): () => void {
  const prevPc = (globalThis as Record<string, unknown>).RTCPeerConnection;
  FakePeerConnection.instances = [];
  (globalThis as Record<string, unknown>).RTCPeerConnection = FakePeerConnection;
  return () => {
    (globalThis as Record<string, unknown>).RTCPeerConnection = prevPc;
    FakePeerConnection.instances = [];
  };
}

/** The most recently constructed fake connection. */
export function lastPeerConnection(): FakePeerConnection {
  const pc = FakePeerConnection.instances.at(-1);
  if (!pc) throw new Error('no RTCPeerConnection was constructed');
  return pc;
}

/** Stands in for `navigator.mediaDevices`; the returned `fire()` is a `devicechange`. */
export function installMediaDevices(methods: Record<string, unknown>): { fire: () => void } {
  const listeners = new Set<() => void>();
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: () => Promise.resolve([]),
      ...methods,
      addEventListener: (_type: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => void listeners.delete(fn),
    },
  });
  return { fire: () => listeners.forEach((fn) => fn()) };
}

let made = 0;
export const track = (kind: 'audio' | 'video'): MediaStreamTrack =>
  ({ kind, id: `${kind}-${(made += 1)}`, stop: vi.fn(), enabled: true, onended: null, contentHint: '' }) as unknown as MediaStreamTrack;

/**
 * A mic, a camera and a window to share. Each capture is a fresh stream of fresh
 * tracks, kept in order. With `holdMic` the mic opens only on `openMic()`, and
 * with `holdCamera` the camera only on `openCamera()`; with `noMic` there is none
 * until `plugMic()`; a device pinned to an id in `gone` is not found.
 */
export function withDevices({ holdMic = false, holdCamera = false, noMic = false, gone = [] as string[] } = {}) {
  const captured = { mic: [] as MediaStream[], camera: [] as MediaStream[], screen: [] as MediaStream[] };
  const held: (() => void)[] = [];
  const heldCameras: (() => void)[] = [];
  let missing = noMic;
  const capture = (kind: keyof typeof captured, tracks: MediaStreamTrack[]): MediaStream => {
    const stream = new FakeMediaStream(tracks) as unknown as MediaStream;
    captured[kind].push(stream);
    return stream;
  };
  vi.stubGlobal('MediaStream', FakeMediaStream);
  const { fire } = installMediaDevices({
    getUserMedia: (c: MediaStreamConstraints) => {
      const pinned = (((c.video || c.audio) as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact;
      if (pinned && gone.includes(pinned)) return Promise.reject(new DOMException('gone', 'NotFoundError'));
      if (c.video && !holdCamera) return Promise.resolve(capture('camera', [track('video')]));
      if (c.video) return new Promise<MediaStream>((resolve) => heldCameras.push(() => resolve(capture('camera', [track('video')]))));
      if (missing) return Promise.reject(new DOMException('no mic', 'NotFoundError'));
      if (!holdMic) return Promise.resolve(capture('mic', [track('audio')]));
      return new Promise<MediaStream>((resolve) => held.push(() => resolve(capture('mic', [track('audio')]))));
    },
    getDisplayMedia: () => Promise.resolve(capture('screen', [track('video'), track('audio')])),
  });
  // 'system': the display capture carries the share's audio itself.
  window.chickadee = { setShareSource: () => Promise.resolve('system' as const) } satisfies BridgeStub as unknown as typeof window.chickadee;
  // jsdom has no AudioContext: the shared one logs, and the raw mic stream is sent.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return {
    captured,
    openMic: () => held.shift()?.(),
    openCamera: () => heldCameras.shift()?.(),
    plugMic: () => {
      missing = false;
    },
    deviceChange: fire,
  };
}

/** The newest capture's track of `kind`. */
export const latest = (streams: MediaStream[], kind: 'audio' | 'video'): MediaStreamTrack =>
  streams.at(-1)!.getTracks().find((t) => t.kind === kind)!;

/** The track each of a connection's senders carries now; null is a held line. */
export const sending = (pc: FakePeerConnection): (MediaStreamTrack | null)[] => pc.senders.map((s) => s.track);
