// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeMeshEncoding, type MeshEncoding } from './encodingParams';
import { createPeerLink, NO_OUTBOUND, OFFER_RESEND_MS, type PeerSignal } from './peerLink';
import { FakeMediaStream, installRtcFakes, lastPeerConnection, type FakePeerConnection } from './rtcFakes';

let restore: () => void;
beforeEach(() => { restore = installRtcFakes(); });
afterEach(() => { restore(); vi.restoreAllMocks(); });

function makeLink(polite: boolean, getEncoding?: () => MeshEncoding) {
  const send = vi.fn<(signal: PeerSignal) => void>();
  const onConnectionState = vi.fn<(state: RTCPeerConnectionState) => void>();
  const link = createPeerLink({
    peerId: 'peer-1',
    polite: () => polite,
    outbound: NO_OUTBOUND,
    iceServers: [],
    send,
    onRemoteStream: vi.fn<(stream: MediaStream) => void>(),
    onConnectionState,
    getEncoding,
  });
  return { link, send, onConnectionState, pc: lastPeerConnection() as FakePeerConnection };
}

const OFFER = { type: 'offer', sdp: 'v=0\r\n' } as RTCSessionDescriptionInit;
const ANSWER = { type: 'answer', sdp: 'v=0\r\n' } as RTCSessionDescriptionInit;

describe('perfect negotiation: glare', () => {
  /**
   * Both sides offered at once. Exactly one must back down, or the connection
   * deadlocks; the impolite peer is the one that keeps its own offer.
   */
  it('the impolite peer ignores a colliding offer', async () => {
    const { link, pc, send } = makeLink(false);
    pc.signalingState = 'have-local-offer'; // our offer is already out
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
    expect(pc.remoteDescription).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('the polite peer yields to a colliding offer and answers it', async () => {
    const { link, pc, send } = makeLink(true);
    pc.signalingState = 'have-local-offer';
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
    expect(pc.remoteDescription).toEqual(OFFER);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'answer' }));
  });

  it('reads the polite getter at each collision', async () => {
    let polite = false;
    const send = vi.fn<(signal: PeerSignal) => void>();
    const link = createPeerLink({
      peerId: 'peer-1',
      polite: () => polite,
      outbound: NO_OUTBOUND,
      iceServers: [],
      send,
      onRemoteStream: vi.fn<(stream: MediaStream) => void>(),
      onConnectionState: vi.fn<(state: RTCPeerConnectionState) => void>(),
    });
    const pc = lastPeerConnection() as FakePeerConnection;
    pc.signalingState = 'have-local-offer';
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
    expect(pc.remoteDescription).toBeNull();
    polite = true;
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
    expect(pc.remoteDescription).toEqual(OFFER);
  });

  it('an offer with no collision is answered by either role', async () => {
    for (const polite of [true, false]) {
      restore();
      restore = installRtcFakes();
      const { link, pc, send } = makeLink(polite);
      pc.signalingState = 'stable';
      await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
      expect(pc.remoteDescription, `polite=${polite}`).toEqual(OFFER);
      expect(send, `polite=${polite}`).toHaveBeenCalledWith(expect.objectContaining({ type: 'answer' }));
    }
  });

  it('an answer is applied without producing another answer', async () => {
    const { link, pc, send } = makeLink(false);
    pc.signalingState = 'have-local-offer';
    await link.handleSignal({ type: 'answer', sdp: ANSWER } as never);
    expect(pc.remoteDescription).toEqual(ANSWER);
    expect(send).not.toHaveBeenCalled();
  });

  /** After ignoring an offer, the peer's trailing candidates are expected noise. */
  it('swallows candidate errors while an offer is being ignored', async () => {
    const { link, pc } = makeLink(false);
    pc.signalingState = 'have-local-offer';
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never); // sets ignoreOffer
    pc.addIceCandidate = vi.fn().mockRejectedValue(new Error('unknown ufrag'));
    await expect(link.handleSignal({ type: 'ice-candidate', candidate: {} } as never)).resolves.toBeUndefined();
  });

  it('applies a candidate that arrives normally', async () => {
    const { link, pc } = makeLink(true);
    await link.handleSignal({ type: 'ice-candidate', candidate: { candidate: 'x' } } as never);
    expect(pc.addedCandidates).toEqual([{ candidate: 'x' }]);
  });

  it('a failing setRemoteDescription is contained, not thrown', async () => {
    const { link, pc } = makeLink(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    pc.setRemoteDescription = vi.fn().mockRejectedValue(new Error('bad sdp'));
    await expect(link.handleSignal({ type: 'offer', sdp: OFFER } as never)).resolves.toBeUndefined();
  });
});

describe('peer link lifecycle', () => {
  it('reports connection-state changes', () => {
    const { pc, onConnectionState } = makeLink(true);
    pc.setConnectionState('connected');
    expect(onConnectionState).toHaveBeenCalledWith('connected');
  });

  it('close() closes the underlying connection', () => {
    const { link, pc } = makeLink(true);
    link.close();
    expect(pc.closed).toBe(true);
  });

  it('restartIce() reaches the connection', () => {
    const { link, pc } = makeLink(true);
    pc.connectionState = 'failed';
    link.restartIce();
    expect(pc.restartIceCalls).toBeGreaterThan(0);
  });

  it('applyEncoding is safe with no senders yet', () => {
    const { link } = makeLink(true);
    expect(() => link.applyEncoding()).not.toThrow();
  });
});

describe('an unanswered offer', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  async function offered() {
    const made = makeLink(false);
    await made.pc.onnegotiationneeded!();
    expect(made.send).toHaveBeenCalledTimes(1);
    return made;
  }

  it('goes out again once, the same SDP, after it has waited OFFER_RESEND_MS', async () => {
    const { link, send } = await offered();
    link.resendUnansweredOffer(Date.now() + OFFER_RESEND_MS - 1);
    expect(send).toHaveBeenCalledTimes(1);
    link.resendUnansweredOffer(Date.now() + OFFER_RESEND_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0]).toEqual(send.mock.calls[0]![0]);
    link.resendUnansweredOffer(Date.now() + 10 * OFFER_RESEND_MS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('is stuck once it has gone OFFER_RESEND_MS unanswered after going out again', async () => {
    const { link } = await offered();
    const resent = Date.now() + OFFER_RESEND_MS;
    expect(link.offerStuck(resent + OFFER_RESEND_MS)).toBe(false);
    link.resendUnansweredOffer(resent);
    expect(link.offerStuck(resent + OFFER_RESEND_MS - 1)).toBe(false);
    expect(link.offerStuck(resent + OFFER_RESEND_MS)).toBe(true);
  });

  it('is neither sent again nor stuck once answered, and the next offer may go out again', async () => {
    const { pc, link, send } = await offered();
    link.resendUnansweredOffer(Date.now() + OFFER_RESEND_MS);
    await link.handleSignal({ type: 'answer', sdp: ANSWER } as never);
    link.resendUnansweredOffer(Date.now() + 10 * OFFER_RESEND_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(link.offerStuck(Date.now() + 10 * OFFER_RESEND_MS)).toBe(false);

    await pc.onnegotiationneeded!();
    link.resendUnansweredOffer(Date.now() + OFFER_RESEND_MS);
    expect(send).toHaveBeenCalledTimes(4);
  });
});

describe('the mic sender', () => {
  const ENCODING = computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', null, 0, 20, true);
  const capture = (kind: 'audio' | 'video'): MediaStream =>
    new FakeMediaStream([{ kind } as MediaStreamTrack]) as unknown as MediaStream;

  // A peer's offer that landed before our mic opened left a receive-only audio line.
  it("a mic set after a peer's offer takes that offer's sender and carries the voice cap", async () => {
    const { link, pc } = makeLink(true, () => ENCODING);
    await link.handleSignal({ type: 'offer', sdp: OFFER } as never);
    const mic = capture('audio');
    link.setOutbound({ ...NO_OUTBOUND, mic });
    expect(pc.getSenders()).toHaveLength(1);
    expect(pc.getSenders()[0].track).toBe(mic.getAudioTracks()[0]);
    expect(pc.getSenders()[0].getParameters().encodings[0].maxBitrate).toBe(ENCODING.mic.maxAverageBitrate);
  });

  it('a new mic replaces the track on the same sender', async () => {
    const { link, pc } = makeLink(true, () => ENCODING);
    link.setOutbound({ ...NO_OUTBOUND, mic: capture('audio') });
    const next = capture('audio');
    link.setOutbound({ ...NO_OUTBOUND, mic: next });
    await Promise.resolve();
    expect(pc.getSenders()).toHaveLength(1);
    expect(pc.getSenders()[0].track).toBe(next.getAudioTracks()[0]);
  });

  it('replaces the screen track when the same stream gets a new video track, and only then', () => {
    const { link, pc } = makeLink(true, () => ENCODING);
    link.setMediaActive({ video: true, screenAudio: false });
    const screen = capture('video');
    link.setOutbound({ ...NO_OUTBOUND, screen });
    const sender = pc.getSenders()[0]!;
    const replaceTrack = vi.spyOn(sender, 'replaceTrack');

    link.setOutbound({ ...NO_OUTBOUND, screen });
    expect(replaceTrack).not.toHaveBeenCalled();

    const old = screen.getVideoTracks()[0]!;
    const next = { kind: 'video', id: 'next' } as MediaStreamTrack;
    screen.removeTrack(old);
    screen.addTrack(next);
    link.setOutbound({ ...NO_OUTBOUND, screen });
    expect(replaceTrack).toHaveBeenCalledWith(next);
    expect(pc.getSenders()[0]!.track).toBe(next);
  });

  it('is left alone when only the camera changes', () => {
    const { link, pc } = makeLink(true, () => ENCODING);
    const mic = capture('audio');
    link.setOutbound({ ...NO_OUTBOUND, mic });
    link.setMediaActive({ video: true, screenAudio: false });
    const [voice] = pc.getSenders();
    const replaceTrack = vi.spyOn(voice!, 'replaceTrack');
    const setParameters = vi.spyOn(voice!, 'setParameters');

    const camera = capture('video');
    link.setOutbound({ ...NO_OUTBOUND, mic, camera });
    expect(pc.getSenders()[1]!.track).toBe(camera.getVideoTracks()[0]);
    expect(replaceTrack).not.toHaveBeenCalled();
    expect(setParameters).not.toHaveBeenCalled();
  });
});

describe('the stage codec', () => {
  const vp8 = { mimeType: 'video/VP8', clockRate: 90000 } as RTCRtpCodec;
  const base = { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'packetization-mode=1;profile-level-id=42001f' } as RTCRtpCodec;
  const high = { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'packetization-mode=1;profile-level-id=64001f' } as RTCRtpCodec;
  const stageOf = (hardware: boolean) =>
    computeMeshEncoding('720p', '30', '1080p', '60', 'high', 'high', 'screen', 1, 20, hardware);
  const codecs = (pc: FakePeerConnection) => (pc.getSenders()[0]!.parameters as { codecs: RTCRtpCodec[] }).codecs;

  /** The screen's video sender, created with `codecs` already negotiated unless `negotiated` is false. */
  function share(hardware: boolean, negotiated = true) {
    const made = makeLink(true, () => stageOf(hardware));
    made.link.setMediaActive({ video: true, screenAudio: false });
    const stream = new FakeMediaStream([{ kind: 'video' } as MediaStreamTrack]) as unknown as MediaStream;
    // Fill the codecs before the sender applies: the fake creates its sender inside setOutbound.
    const add = made.pc.addTrack.bind(made.pc);
    made.pc.addTrack = (t, ...s) => {
      const sender = add(t, ...s);
      if (negotiated) (sender.parameters as { codecs: RTCRtpCodec[] }).codecs = [vp8, base, high];
      return sender;
    };
    made.link.setOutbound({ ...NO_OUTBOUND, screen: stream });
    return made;
  }

  it('assigns the High H.264 entry to a stage encoding with the codec', () => {
    const { pc } = share(true);
    expect(pc.getSenders()[0]!.parameters.encodings[0]!.codec).toBe(high);
  });

  it('assigns the VP8 entry to an encoding without the codec', () => {
    const { pc } = share(false);
    expect(pc.getSenders()[0]!.parameters.encodings[0]!.codec).toBe(vp8);
  });

  it('picks the codec once the line is answered and signaling is stable again', async () => {
    const { link, pc } = share(true, false);
    expect(pc.getSenders()[0]!.parameters.encodings[0]!.codec).toBeUndefined();
    codecs(pc).push(vp8, base, high);
    await link.handleSignal({ type: 'answer', sdp: ANSWER } as never);
    expect(pc.getSenders()[0]!.parameters.encodings[0]!.codec).toBe(high);
  });
});
