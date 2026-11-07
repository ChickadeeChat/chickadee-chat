/**
 * Pure media-constraint helpers shared by the peer mesh: resolution presets and
 * the local mic-processing graph. No React, no module state: safe to import
 * anywhere.
 */

export const RESOLUTION_MAP: Record<string, { width: number; height: number }> = {
  '480p': { width: 854, height: 480 },
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
  '4K': { width: 3840, height: 2160 },
};

/** The mic getUserMedia audio constraints for a device + the user's DSP toggles. */
export function buildMicAudioConstraints(
  deviceId: string,
  echoCancellation: boolean,
  autoGainControl: boolean,
  noiseSuppression: boolean,
): MediaTrackConstraints {
  return {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    // 'all', not true: true cancels only Chromium's own playout, 'all' also a game on speakers (measured -32 dB more).
    echoCancellation: echoCancellation ? 'all' : false,
    autoGainControl,
    noiseSuppression,
  };
}

/**
 * True when a getUserMedia rejection looks like it was caused by a specific
 * `deviceId` constraint pointing at a device that no longer exists (unplugged
 * headset, Windows default-device swap) rather than "no mic at all":
 * `OverconstrainedError`/`NotFoundError` are worth one retry against the
 * system default device; anything else (e.g. `NotAllowedError` permission
 * denial, `NotReadableError` device genuinely busy) is not.
 */
export function isStaleDeviceError(err: unknown): boolean {
  const name = err instanceof DOMException ? err.name : undefined;
  return name === 'OverconstrainedError' || name === 'NotFoundError';
}

/**
 * The camera/screen video capture constraints for a resolution preset +
 * framerate setting, falling back to `fallback` (a RESOLUTION_MAP key) for an
 * unknown preset and 30 fps for an unparsable framerate. `deviceId` pins a
 * camera the way the mic constraints do; the screen path passes nothing, since
 * a screen source is chosen by the picker, not enumerated.
 */
export function buildVideoCaptureConstraints(
  resolution: string,
  framerate: string,
  fallback: string,
  deviceId = '',
): MediaTrackConstraints {
  const res = RESOLUTION_MAP[resolution] || RESOLUTION_MAP[fallback];
  const fps = parseInt(framerate, 10) || 30;
  return {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    width: { ideal: res.width },
    height: { ideal: res.height },
    frameRate: { ideal: fps },
  };
}

const MIC_ANALYSER_FFT_SIZE = 256;

/**
 * Build the local mic processing chain on the shared AudioContext:
 *   source → gain → output (the voice bus gate)
 *                 ↘ analyser (tap)
 * The caller may insert a suppressor between source and gain.
 * The analyser taps the post-gain signal, before the transmit gate, feeding
 * voice-activation (VAD) and the settings mic meter.
 */
export function createMicProcessingGraph(
  ctx: AudioContext,
  rawStream: MediaStream,
  volume: number,
  output: AudioNode,
): {
  source: MediaStreamAudioSourceNode;
  gainNode: GainNode;
  analyserNode: AnalyserNode;
} {
  const source = ctx.createMediaStreamSource(rawStream);
  const gainNode = ctx.createGain();
  gainNode.gain.value = volume;
  const analyserNode = ctx.createAnalyser();
  analyserNode.fftSize = MIC_ANALYSER_FFT_SIZE;

  source.connect(gainNode);
  gainNode.connect(analyserNode);
  gainNode.connect(output);

  return { source, gainNode, analyserNode };
}

/**
 * The outgoing voice: gate → MediaStreamDestination. Its stream outlives every
 * device mic, and the gate (gain 1 open, 0 closed) is the transmit gate.
 */
export function createVoiceBus(
  ctx: AudioContext,
  open: boolean,
): { gate: GainNode; destination: AudioNode; stream: MediaStream } {
  const gate = ctx.createGain();
  gate.gain.value = open ? 1 : 0;
  const destination = ctx.createMediaStreamDestination();
  gate.connect(destination);
  return { gate, destination, stream: destination.stream };
}
