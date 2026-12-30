// The sharer under test: one window capture, one encoder per viewer, set up as peerLink.applyVideoEncoding does.
import { computeStageEncoding, pickCodec } from '../../apps/desktop/src/renderer/src/webrtc/encodingParams';
import { buildVideoCaptureConstraints } from '../../apps/desktop/src/renderer/src/webrtc/mediaConstraints';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const answers = new Map<number, (sdp: string) => void>();
const pcs: RTCPeerConnection[] = [];
let ws: WebSocket;
let track: MediaStreamTrack;

async function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((r) => (pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && r()));
}

async function start(port: number): Promise<void> {
  ws = new WebSocket(`ws://127.0.0.1:${port}/share`);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    answers.get(m.id)?.(m.sdp);
  };
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: buildVideoCaptureConstraints('1080p', '30', '1080p') });
  track = stream.getVideoTracks()[0];
  track.contentHint = 'motion';
}

/** Grows the call to `n` viewers and applies the default stage encoding (High, 20 Mbps upload budget). */
async function viewers(n: number): Promise<void> {
  while (pcs.length < n) {
    const pc = new RTCPeerConnection();
    const id = pcs.push(pc);
    pc.addTrack(track, new MediaStream([track]));
    await pc.setLocalDescription();
    await gathered(pc);
    const answer = new Promise<string>((r) => answers.set(id, r));
    ws.send(JSON.stringify({ id, sdp: pc.localDescription!.sdp }));
    await pc.setRemoteDescription({ type: 'answer', sdp: await answer });
  }
  const enc = computeStageEncoding('screen', '1080p', '30', 'high', n, 20);
  for (const pc of pcs) {
    while (pc.connectionState !== 'connected') await sleep(50);
    const sender = pc.getSenders()[0];
    const params = sender.getParameters() as any;
    const e = params.encodings[0];
    e.maxBitrate = enc.maxBitrate;
    e.maxFramerate = enc.maxFramerate;
    e.scaleResolutionDownBy = enc.scaleResolutionDownBy ?? 1;
    e.scaleResolutionDownTo = enc.scaleResolutionDownTo;
    e.codec = pickCodec(params.codecs, 'H264');
    params.degradationPreference = enc.degradationPreference;
    await sender.setParameters(params);
  }
}

const stats = () =>
  Promise.all(
    pcs.map(async (pc) => {
      let o: any;
      (await pc.getStats()).forEach((r: any) => {
        if (r.type === 'outbound-rtp') o = r;
      });
      return { t: o.timestamp, frames: o.framesEncoded, encodeS: o.totalEncodeTime, qp: o.qpSum, bytes: o.bytesSent, encoder: o.encoderImplementation };
    }),
  );

Object.assign(window, { start, viewers, stats });
