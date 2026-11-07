// Side-effect module: answers main's transcode requests (decode here, encode with the wasm LAME).
import mp3WasmUrl from 'wasm-media-encoders/wasm/mp3?url';
import type { TranscodeProfile } from '../../../ipc/channels';
import { CLIP_SAMPLE_RATE, encodeMp3, processClip } from './clipProcess';

const DECODE_ERROR = "Couldn't read this audio file.";

// Compiled once, on the first request.
let encoderModule: Promise<WebAssembly.Module> | null = null;
function loadEncoderModule(): Promise<WebAssembly.Module> {
  return (encoderModule ??= fetch(mp3WasmUrl)
    .then((res) => res.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes)));
}

async function transcode(input: Uint8Array, profile: TranscodeProfile): Promise<{ mp3: Uint8Array; durationMs: number }> {
  let decoded: AudioBuffer;
  try {
    const copy = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
    decoded = await new OfflineAudioContext(1, 1, CLIP_SAMPLE_RATE).decodeAudioData(copy);
  } catch {
    throw new Error(DECODE_ERROR);
  }
  const pcm = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  const { channels, kbps } = processClip(pcm, profile);
  const mp3 = await encodeMp3(channels, kbps, await loadEncoderModule());
  return { mp3, durationMs: Math.round(channels[0].length / (CLIP_SAMPLE_RATE / 1000)) };
}

if (typeof window.chickadee?.onTranscodeRequest === 'function') {
  window.chickadee.onTranscodeRequest((id, input, profile) => {
    transcode(input, profile).then(
      (result) => window.chickadee.sendTranscodeResult(id, result),
      (err) => {
        const decodeFailed = err instanceof Error && err.message === DECODE_ERROR;
        if (!decodeFailed) console.error('transcode failed', err);
        // Only user copy crosses the IPC; main shows this string as is.
        window.chickadee.sendTranscodeResult(id, { error: decodeFailed ? DECODE_ERROR : "Couldn't import this file." });
      },
    );
  });
}
