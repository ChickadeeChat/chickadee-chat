/**
 * Measures what Chromium ACTUALLY does with our Opus and video encoding config,
 * by running two RTCPeerConnections in loopback inside a hidden Electron window.
 *
 * It imports the REAL `sdp.ts`, `encodingParams.ts` and `peerLink.ts` rather than a copy, so a
 * renamed export fails the bundle instead of silently probing stale logic.
 * (`@chickadee/shared` resolves through the workspace link to its TypeScript source.)
 *
 * Every check states the answer it expects. A run that prints only PASS means
 * the encoding assumptions in docs/agents/media.md still hold on this Chromium.
 */

import { tuneOpusSdp } from '../../apps/desktop/src/renderer/src/webrtc/sdp';
import { createPeerLink, type PeerLink, type PeerSignal } from '../../apps/desktop/src/renderer/src/webrtc/peerLink';
import {
  computeAudioEncoding,
  computeScreenAudioEncoding,
  computeVideoEncoding,
  pickCodec,
  softwareH264,
} from '../../apps/desktop/src/renderer/src/webrtc/encodingParams';

const RAMP_MS = Number(new URLSearchParams(location.search).get('ramp') ?? 4000);
const MEASURE_MS = Number(new URLSearchParams(location.search).get('measure') ?? 6000);

/** Hard-panned tones, so any mono downmix anywhere in the pipeline is visible. */
const LEFT_HZ = 440;
const RIGHT_HZ = 1320;

type Check = { name: string; expected: string; actual: string; pass: boolean };

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function stereoSource(ctx: AudioContext): MediaStream {
  const l = ctx.createOscillator();
  const r = ctx.createOscillator();
  l.frequency.value = LEFT_HZ;
  r.frequency.value = RIGHT_HZ;
  const merger = ctx.createChannelMerger(2);
  const gl = ctx.createGain();
  const gr = ctx.createGain();
  gl.gain.value = 0.5;
  gr.gain.value = 0.5;
  l.connect(gl).connect(merger, 0, 0);
  r.connect(gr).connect(merger, 0, 1);
  const dest = ctx.createMediaStreamDestination();
  merger.connect(dest);
  l.start();
  r.start();
  return dest.stream;
}

/**
 * Split the received track and compare each channel's own tone against the other's.
 * True stereo separates by ~100 dB; any downmix lands both tones in both channels.
 */
function channelVerdict(ctx: AudioContext, stream: MediaStream): () => string {
  const splitter = ctx.createChannelSplitter(2);
  ctx.createMediaStreamSource(stream).connect(splitter);
  const a0 = ctx.createAnalyser();
  const a1 = ctx.createAnalyser();
  a0.fftSize = 8192;
  a1.fftSize = 8192;
  splitter.connect(a0, 0);
  splitter.connect(a1, 1);
  const peak = (d: Float32Array, hz: number): number => {
    const c = Math.round((hz / (ctx.sampleRate / 2)) * d.length);
    let best = -Infinity;
    for (let i = Math.max(0, c - 3); i <= Math.min(d.length - 1, c + 3); i++) {
      if (d[i] > best) best = d[i];
    }
    return best;
  };
  return () => {
    const d0 = new Float32Array(a0.frequencyBinCount);
    const d1 = new Float32Array(a1.frequencyBinCount);
    a0.getFloatFrequencyData(d0);
    a1.getFloatFrequencyData(d1);
    const sep0 = peak(d0, LEFT_HZ) - peak(d0, RIGHT_HZ);
    const sep1 = peak(d1, RIGHT_HZ) - peak(d1, LEFT_HZ);
    return sep0 > 15 && sep1 > 15 ? 'stereo' : 'mono';
  };
}

function noisyCanvasStream(): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  // Fresh noise every frame, so the encoder cannot compress its way under the cap
  // and a measured rate reflects the cap rather than a static source.
  setInterval(() => {
    for (let y = 0; y < 720; y += 40) {
      for (let x = 0; x < 1280; x += 40) {
        ctx.fillStyle = `rgb(${(Math.random() * 255) | 0},${(Math.random() * 255) | 0},${(Math.random() * 255) | 0})`;
        ctx.fillRect(x, y, 40, 40);
      }
    }
  }, 1000 / 30);
  return canvas.captureStream(30);
}

interface Wired {
  pc1: RTCPeerConnection;
  pc2: RTCPeerConnection;
  received: MediaStream[];
}

async function wire(
  tracks: MediaStream[],
  mungeOffer: (s: string) => string,
  mungeAnswer: (s: string) => string,
): Promise<Wired> {
  const pc1 = new RTCPeerConnection();
  const pc2 = new RTCPeerConnection();
  pc1.onicecandidate = (e) => e.candidate && pc2.addIceCandidate(e.candidate);
  pc2.onicecandidate = (e) => e.candidate && pc1.addIceCandidate(e.candidate);

  const received: MediaStream[] = [];
  const allArrived = new Promise<void>((resolve) => {
    pc2.ontrack = (e) => {
      received.push(new MediaStream([e.track]));
      if (received.length === tracks.length) resolve();
    };
  });

  for (const s of tracks) for (const t of s.getTracks()) pc1.addTrack(t, s);

  const offer = await pc1.createOffer();
  offer.sdp = mungeOffer(offer.sdp ?? '');
  await pc1.setLocalDescription(offer);
  await pc2.setRemoteDescription(offer);
  const answer = await pc2.createAnswer();
  answer.sdp = mungeAnswer(answer.sdp ?? '');
  await pc2.setLocalDescription(answer);
  await pc1.setRemoteDescription(answer);

  await allArrived;
  // Chromium runs a remote audio pipeline only once the stream is attached to an
  // element; muted so a probe run stays silent.
  for (const s of received) {
    if (s.getAudioTracks().length === 0) continue;
    const el = document.createElement('audio');
    el.srcObject = s;
    el.muted = true;
    document.body.appendChild(el);
    void el.play().catch(() => {});
  }
  const t0 = Date.now();
  while (pc1.connectionState !== 'connected' && Date.now() - t0 < 10_000) await sleep(100);
  return { pc1, pc2, received };
}

/**
 * kbps per sender of the given kind, in addTrack (m-line) order. Stats ids order
 * nothing: sorted by id, the two Opus lines swapped between runs (measured).
 */
async function rates(pc: RTCPeerConnection, kind: 'audio' | 'video', ms: number): Promise<number[]> {
  const senders = pc.getSenders().filter((s) => s.track?.kind === kind);
  const snap = (): Promise<{ bytes: number; ts: number }[]> =>
    Promise.all(
      senders.map(async (s) => {
        let row = { bytes: 0, ts: 0 };
        (await s.getStats()).forEach((r: any) => {
          if (r.type === 'outbound-rtp') row = { bytes: r.bytesSent, ts: r.timestamp };
        });
        return row;
      }),
    );
  const a = await snap();
  await sleep(ms);
  const b = await snap();
  // bytes * 8 / milliseconds is already kbps.
  return b.map((cur, i) => (cur.ts > a[i].ts ? Math.round(((cur.bytes - a[i].bytes) * 8) / (cur.ts - a[i].ts)) : 0));
}

async function audioChecks(ctx: AudioContext, checks: Check[]): Promise<void> {
  const id = (s: string): string => s;

  // Chromium's untouched offer, for the record: it declares no stereo capability,
  // which is why omitting our own stereo params silently means mono.
  {
    const pc = new RTCPeerConnection();
    const s = stereoSource(ctx);
    pc.addTrack(s.getAudioTracks()[0], s);
    const offer = await pc.createOffer();
    const fmtp = (offer.sdp ?? '').split(/\r\n|\n/).find((l) => l.includes('minptime')) ?? '';
    checks.push({
      name: 'Chromium offers no stereo=1 of its own',
      expected: 'no stereo param',
      actual: fmtp.includes('stereo') ? fmtp : 'absent',
      pass: !fmtp.includes('stereo'),
    });
    pc.close();
    s.getTracks().forEach((t) => t.stop());
  }

  // Each shipped mic tier should hit its stated number, mono.
  for (const tier of ['high', 'balanced', 'saver'] as const) {
    const enc = computeAudioEncoding(tier);
    const src = stereoSource(ctx);
    const tuning = { mic: enc };
    const { pc1, received } = await wire([src], (s) => tuneOpusSdp(s, tuning), (s) => tuneOpusSdp(s, tuning));
    const verdict = channelVerdict(ctx, received[0]);
    await sleep(RAMP_MS);
    const [kbps] = await rates(pc1, 'audio', MEASURE_MS);
    const want = enc.maxAverageBitrate / 1000;
    checks.push({
      name: `mic tier '${tier}' sends its stated bitrate, mono`,
      expected: `~${want} kbps, mono`,
      actual: `${kbps} kbps, ${verdict()}`,
      pass: Math.abs(kbps - want) <= Math.max(4, want * 0.15) && verdict() === 'mono',
    });
    pc1.close();
    src.getTracks().forEach((t) => t.stop());
  }

  // The whole point of the m-line split: one call, two different fmtp lines, and
  // a screen-audio track that survives as real stereo.
  {
    const tuning = { mic: computeAudioEncoding('high'), screenAudio: computeScreenAudioEncoding() };
    const mic = stereoSource(ctx);
    const share = stereoSource(ctx);
    const { pc1, received } = await wire([mic, share], (s) => tuneOpusSdp(s, tuning), (s) => tuneOpusSdp(s, tuning));
    const micVerdict = channelVerdict(ctx, received[0]);
    const shareVerdict = channelVerdict(ctx, received[1]);
    await sleep(RAMP_MS);
    const [micKbps, shareKbps] = await rates(pc1, 'audio', MEASURE_MS);
    const wantShare = tuning.screenAudio.maxAverageBitrate / 1000;
    checks.push({
      name: 'first Opus m-line (mic) stays mono at the voice tier',
      expected: '~48 kbps, mono',
      actual: `${micKbps} kbps, ${micVerdict()}`,
      pass: micVerdict() === 'mono' && Math.abs(micKbps - 48) <= 8,
    });
    checks.push({
      name: 'second Opus m-line (screen audio) is STEREO at its own bitrate',
      expected: `~${wantShare} kbps, stereo`,
      actual: `${shareKbps} kbps, ${shareVerdict()}`,
      pass: shareVerdict() === 'stereo' && Math.abs(shareKbps - wantShare) <= wantShare * 0.2,
    });
    pc1.close();
    mic.getTracks().forEach((t) => t.stop());
    share.getTracks().forEach((t) => t.stop());
  }

  // Directionality. This is why peerLink ALSO caps via setParameters: the SDP
  // half alone would bound download and leave upload at the codec default.
  {
    const tuning = { mic: computeAudioEncoding('saver') }; // 24 kbps
    const src = stereoSource(ctx);
    const { pc1 } = await wire([src], (s) => tuneOpusSdp(s, tuning), id);
    await sleep(RAMP_MS);
    const [kbps] = await rates(pc1, 'audio', MEASURE_MS);
    checks.push({
      name: 'a cap only in our LOCAL description does not bind our encoder',
      expected: 'ignored (codec default, ~32 kbps)',
      actual: `${kbps} kbps`,
      pass: kbps > 28,
    });
    pc1.close();
    src.getTracks().forEach((t) => t.stop());
  }
  {
    const tuning = { mic: computeAudioEncoding('saver') };
    const src = stereoSource(ctx);
    const { pc1 } = await wire([src], id, (s) => tuneOpusSdp(s, tuning));
    await sleep(RAMP_MS);
    const [kbps] = await rates(pc1, 'audio', MEASURE_MS);
    checks.push({
      name: 'a cap in our REMOTE description DOES bind our encoder',
      expected: '~24 kbps',
      actual: `${kbps} kbps`,
      pass: Math.abs(kbps - 24) <= 5,
    });
    pc1.close();
    src.getTracks().forEach((t) => t.stop());
  }

  // And that setParameters is what actually bounds our own upload.
  {
    const src = stereoSource(ctx);
    const { pc1 } = await wire([src], id, id);
    const sender = pc1.getSenders().find((s) => s.track?.kind === 'audio')!;
    const p = sender.getParameters();
    if (p.encodings?.length) {
      p.encodings[0].maxBitrate = 16_000;
      await sender.setParameters(p);
    }
    await sleep(RAMP_MS);
    const [kbps] = await rates(pc1, 'audio', MEASURE_MS);
    checks.push({
      name: 'setParameters maxBitrate bounds our own audio upload',
      expected: '~16 kbps',
      actual: `${kbps} kbps`,
      pass: kbps <= 22,
    });
    pc1.close();
    src.getTracks().forEach((t) => t.stop());
  }
}

async function videoChecks(checks: Check[]): Promise<void> {
  const id = (s: string): string => s;
  const stream = noisyCanvasStream();

  // The encoder must honour the caps the tier table produces. Only the low ones
  // are asserted: in loopback the bandwidth estimator has not ramped far enough
  // in one measurement window to reach the high ones, so those say nothing.
  for (const cap of [2_400_000, 1_710_000]) {
    const { pc1 } = await wire([stream], id, id);
    const sender = pc1.getSenders().find((s) => s.track?.kind === 'video')!;
    const p = sender.getParameters();
    if (p.encodings?.length) {
      p.encodings[0].maxBitrate = cap;
      p.encodings[0].maxFramerate = 30;
      await sender.setParameters(p);
    }
    await sleep(RAMP_MS);
    const [kbps] = await rates(pc1, 'video', MEASURE_MS);
    const want = cap / 1000;
    checks.push({
      name: `video honours a ${want} kbps cap`,
      expected: `<= ~${Math.round(want * 1.1)} kbps`,
      actual: `${kbps} kbps`,
      pass: kbps <= want * 1.1,
    });
    pc1.close();
  }

  // The two encoding-parameter traps: undefined must CLEAR a cap, and a stage
  // encoding (which omits scaleResolutionDownBy) must not inherit a thumbnail's.
  {
    const { pc1 } = await wire([stream], id, id);
    const sender = pc1.getSenders().find((s) => s.track?.kind === 'video')!;

    const thumb = computeVideoEncoding('camera', '720p', '30', 'high', 'thumbnail');
    const pt = sender.getParameters();
    pt.encodings[0].maxBitrate = thumb.maxBitrate;
    pt.encodings[0].maxFramerate = thumb.maxFramerate;
    pt.encodings[0].scaleResolutionDownBy = thumb.scaleResolutionDownBy ?? 1;
    pt.encodings[0].scaleResolutionDownTo = thumb.scaleResolutionDownTo;
    await sender.setParameters(pt);

    // Mirrors peerLink.applyVideoEncoding: keep these four lines in step with it.
    const stage = computeVideoEncoding('camera', '720p', '30', 'max', 'stage');
    const ps = sender.getParameters();
    ps.encodings[0].maxBitrate = stage.maxBitrate;
    ps.encodings[0].maxFramerate = stage.maxFramerate;
    ps.encodings[0].scaleResolutionDownBy = stage.scaleResolutionDownBy ?? 1;
    ps.encodings[0].scaleResolutionDownTo = stage.scaleResolutionDownTo;
    await sender.setParameters(ps);

    const after = sender.getParameters().encodings[0];
    checks.push({
      name: 'maxBitrate = undefined clears a previous cap',
      expected: 'cleared',
      actual: after.maxBitrate == null ? 'cleared' : `still ${after.maxBitrate}`,
      pass: after.maxBitrate == null,
    });
    checks.push({
      name: 'thumbnail -> stage promotion restores full resolution',
      expected: 'scaleResolutionDownBy 1, no scaleResolutionDownTo',
      actual: `scaleResolutionDownBy ${after.scaleResolutionDownBy ?? 1}, ${after.scaleResolutionDownTo ? `scaleResolutionDownTo ${JSON.stringify(after.scaleResolutionDownTo)}` : 'no scaleResolutionDownTo'}`,
      pass: (after.scaleResolutionDownBy ?? 1) === 1 && after.scaleResolutionDownTo == null,
    });
    pc1.close();
  }

  stream.getTracks().forEach((t) => t.stop());
}

/** The outbound video entry and the mime type of the codec it reports. */
async function encoderOf(pc: RTCPeerConnection): Promise<{ mimeType: string; impl: string; powerEfficient: unknown; endsH264: boolean }> {
  const report = await pc.getStats();
  let out: any;
  report.forEach((r: any) => {
    if (r.type === 'outbound-rtp' && r.kind === 'video') out = r;
  });
  const codec: any = out && report.get(out.codecId);
  return {
    mimeType: codec?.mimeType ?? 'none',
    impl: out?.encoderImplementation ?? 'unknown',
    powerEfficient: out?.powerEfficientEncoder,
    endsH264: softwareH264([...(report as any).values()]),
  };
}

async function codecChecks(checks: Check[]): Promise<void> {
  const id = (s: string): string => s;
  // Chromium reports encoder stats only to a page that is capturing.
  const capture = await navigator.mediaDevices.getDisplayMedia({ video: true });
  const stream = noisyCanvasStream();

  {
    const pc = new RTCPeerConnection();
    pc.addTrack(stream.getVideoTracks()[0], stream);
    const n = pc.getSenders()[0].getParameters().codecs.length;
    checks.push({
      name: 'a sender has no codecs to pick from before negotiation',
      expected: '0 codecs',
      actual: `${n} codecs`,
      pass: n === 0,
    });
    pc.close();
  }

  {
    const { pc1 } = await wire([stream], id, id);
    const sender = pc1.getSenders().find((s) => s.track?.kind === 'video')!;
    const setCodec = async (codec: 'VP8' | 'H264' | undefined): Promise<void> => {
      const p = sender.getParameters();
      // Mirrors peerLink.applyVideoEncoding.
      (p.encodings[0] as any).codec = codec && pickCodec(p.codecs as RTCRtpCodec[], codec);
      await sender.setParameters(p);
    };

    await setCodec('H264');
    await sleep(RAMP_MS);
    const h264 = await encoderOf(pc1);
    checks.push({
      name: "the stage's H.264 runs on a hardware encoder",
      expected: 'video/H264, powerEfficientEncoder true',
      actual: `${h264.mimeType}, ${h264.impl}, powerEfficientEncoder ${h264.powerEfficient}`,
      pass: h264.mimeType === 'video/H264' && h264.powerEfficient === true,
    });

    // A viewer with hardware acceleration off cannot receive High, so its link picks from what is left.
    const withoutHigh = sender.getParameters();
    const lowerProfiles = (withoutHigh.codecs as RTCRtpCodec[]).filter((c) => !c.sdpFmtpLine?.includes('profile-level-id=64'));
    (withoutHigh.encodings[0] as any).codec = pickCodec(lowerProfiles, 'H264');
    await sender.setParameters(withoutHigh);
    await sleep(RAMP_MS);
    const lower = await encoderOf(pc1);
    checks.push({
      name: "without High, the stage's H.264 still runs on a hardware encoder",
      expected: 'video/H264, powerEfficientEncoder true',
      actual: `${lower.mimeType}, ${lower.impl}, powerEfficientEncoder ${lower.powerEfficient}`,
      pass: lower.mimeType === 'video/H264' && lower.powerEfficient === true,
    });

    await setCodec(undefined);
    await sleep(1500);
    const kept = await encoderOf(pc1);
    checks.push({
      name: 'clearing encodings[0].codec keeps the last codec',
      expected: 'video/H264',
      actual: kept.mimeType,
      pass: kept.mimeType === 'video/H264',
    });

    await setCodec('VP8');
    await sleep(1500);
    const back = await encoderOf(pc1);
    checks.push({
      name: 'setting VP8 explicitly switches back',
      expected: 'video/VP8',
      actual: back.mimeType,
      pass: back.mimeType === 'video/VP8',
    });

    // A peer without VP8 leaves our thumbnail on the first negotiated codec, H.264 Baseline.
    const small = sender.getParameters();
    const baseline = (small.codecs as RTCRtpCodec[]).filter((c) => c.sdpFmtpLine?.includes('profile-level-id=4200'));
    (small.encodings[0] as any).codec = pickCodec(baseline, 'H264');
    (small.encodings[0] as any).scaleResolutionDownTo = { maxWidth: 426, maxHeight: 240 };
    await sender.setParameters(small);
    await sleep(RAMP_MS);
    const thumbnail = await encoderOf(pc1);
    checks.push({
      name: 'a thumbnail in H.264 runs in software and does not end H.264 for the session',
      expected: 'video/H264, powerEfficientEncoder false, ends H.264 false',
      actual: `${thumbnail.mimeType}, ${thumbnail.impl}, powerEfficientEncoder ${thumbnail.powerEfficient}, ends H.264 ${thumbnail.endsH264}`,
      pass: thumbnail.mimeType === 'video/H264' && thumbnail.powerEfficient === false && !thumbnail.endsH264,
    });
    pc1.close();
  }

  stream.getTracks().forEach((t) => t.stop());
  capture.getTracks().forEach((t) => t.stop());
}

/**
 * Which audio m-line the mic lands on when it opens after a share, through the real peerLink.ts: the per-line
 * Opus tuning (sdp.ts) treats the first as the mic. Their end is a plain pc with its own mic; ICE is skipped,
 * since only the negotiated m-line order is in question.
 */
async function micLineChecks(ctx: AudioContext, checks: Check[]): Promise<void> {
  for (const theirOfferWaits of [false, true]) {
    const source = (): MediaStream => ctx.createMediaStreamDestination().stream;
    const screen = source();
    const mic = source();
    const theirMic = source();
    const them = new RTCPeerConnection();
    them.addTrack(theirMic.getAudioTracks()[0], theirMic);
    let link: PeerLink | null = null;
    const send = (m: PeerSignal): void => {
      if (m.type !== 'offer' && m.type !== 'answer') return;
      void (async () => {
        await them.setRemoteDescription(m.sdp);
        if (m.type !== 'offer') return;
        await them.setLocalDescription(await them.createAnswer());
        await link!.handleSignal({ type: 'answer', from: 'them', sdp: them.localDescription! } as PeerSignal);
      })();
    };
    const settle = async (): Promise<void> => {
      for (let stable = 0; stable < 4; await sleep(50)) stable = link!.pc.signalingState === 'stable' && them.signalingState === 'stable' ? stable + 1 : 0;
    };
    if (theirOfferWaits) await them.setLocalDescription(await them.createOffer());
    link = createPeerLink({
      peerId: 'them',
      polite: () => true,
      outbound: { mic: null, camera: null, screen },
      iceServers: [],
      send,
      onRemoteStream: () => {},
      onConnectionState: () => {},
    });
    // usePeerMesh's admit: a viewer already wants our share audio, then the offer queued for the link is applied.
    link.setMediaActive({ video: false, screenAudio: true });
    if (theirOfferWaits) await link.handleSignal({ type: 'offer', from: 'them', sdp: them.localDescription! } as PeerSignal);
    await settle();
    link.setOutbound({ mic, camera: null, screen });
    await settle();
    const mids = [...(link.pc.localDescription?.sdp ?? '').split(/\r\n(?=m=)/)].filter((s) => s.startsWith('m=audio')).map((s) => /a=mid:(\S+)/.exec(s)?.[1]);
    const micMid = link.pc.getTransceivers().find((t) => t.sender.track === mic.getAudioTracks()[0])?.mid;
    const line = mids.indexOf(micMid ?? undefined);
    checks.push({
      name: `a mic opened after a share lands on the first audio line (${theirOfferWaits ? 'their offer waited for the link' : 'we offered'})`,
      expected: 'audio line 0',
      actual: `audio line ${line} of ${mids.length}`,
      pass: line === 0,
    });
    link.close();
    them.close();
  }
}

/** The voice bus carries no input while nobody is on the mic; Opus DTX must keep the sender alive for the peer's health check. */
async function voiceBusChecks(ctx: AudioContext, checks: Check[]): Promise<void> {
  const gate = ctx.createGain();
  gate.gain.value = 0;
  const dest = ctx.createMediaStreamDestination();
  gate.connect(dest);
  const other = stereoSource(ctx);
  const { pc1 } = await wire([dest.stream, other], (s) => s, (s) => s);
  const sender = pc1.getSenders().find((x) => x.track === dest.stream.getAudioTracks()[0])!;
  const packets = async (): Promise<number> => {
    let n = 0;
    (await sender.getStats()).forEach((r: any) => {
      if (r.type === 'outbound-rtp') n = r.packetsSent;
    });
    return n;
  };
  const before = await packets();
  await sleep(MEASURE_MS / 2);
  const after = await packets();
  const mids = (pc1.localDescription?.sdp ?? '').split(/\r\n(?=m=)/).filter((m) => m.startsWith('m=audio')).map((m) => /a=mid:(\S+)/.exec(m)?.[1]);
  const line = mids.indexOf(pc1.getTransceivers().find((t) => t.sender === sender)?.mid ?? undefined);
  checks.push({
    name: 'a silent voice bus (gate at 0, no input) keeps sending on the first Opus m-line',
    expected: 'packetsSent advances, audio line 0',
    actual: `packetsSent ${before} -> ${after}, audio line ${line}`,
    pass: after > before && line === 0,
  });
  pc1.close();
  other.getTracks().forEach((t) => t.stop());
}

(window as unknown as { runProbe: () => Promise<Check[]> }).runProbe = async () => {
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.resume();
  const checks: Check[] = [];
  await micLineChecks(ctx, checks);
  await voiceBusChecks(ctx, checks);
  await audioChecks(ctx, checks);
  await videoChecks(checks);
  await codecChecks(checks);
  return checks;
};
