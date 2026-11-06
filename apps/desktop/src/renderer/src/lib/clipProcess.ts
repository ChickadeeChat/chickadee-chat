import { createEncoder } from 'wasm-media-encoders';
import { MAX_CLIP_DURATION_S, trimEdgeFades } from '@chickadee/shared';
import type { TranscodeProfile } from '../../../ipc/channels';

export const CLIP_SAMPLE_RATE = 48000;

const NORM_FRAME = 9600; // 200 ms
const NORM_PEAK = 0.95;
const NORM_MAX_GAIN = 10;
const NORM_WINDOW = 5;
const NORM_SIGMA = (NORM_WINDOW / 2 - 1) / 3 + 1 / 3;

function gaussianWeights(): number[] {
  const half = (NORM_WINDOW - 1) / 2;
  const raw = Array.from({ length: NORM_WINDOW }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * NORM_SIGMA ** 2)));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / sum);
}

/** Single-pass port of ffmpeg's `dynaudnorm=f=200:g=5`: per-frame gain, min-filtered then Gaussian-smoothed, ramped across each frame. */
export function normalize(channels: Float32Array[]): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  const frames = Math.ceil(length / NORM_FRAME);
  const gains: number[] = [];
  for (let f = 0; f < frames; f++) {
    const end = Math.min(length, (f + 1) * NORM_FRAME);
    let peak = 0;
    for (const ch of channels) for (let i = f * NORM_FRAME; i < end; i++) peak = Math.max(peak, Math.abs(ch[i]));
    gains.push(peak > 0 ? Math.min(NORM_PEAK / peak, NORM_MAX_GAIN) : NORM_MAX_GAIN);
  }
  const pad = (NORM_WINDOW - 1) / 2;
  const padded = (list: number[]): number[] => [...Array<number>(pad).fill(1), ...list, ...Array<number>(pad).fill(1)];
  const withEnds = padded(gains);
  const minima = gains.map((_, f) => Math.min(...withEnds.slice(f, f + NORM_WINDOW)));
  const weights = gaussianWeights();
  const withEnds2 = padded(minima);
  const smooth = minima.map((_, f) => weights.reduce((acc, w, k) => acc + w * withEnds2[f + k], 0));

  return channels.map((ch) => {
    const out = new Float32Array(length);
    let prev = 1;
    for (let f = 0; f < frames; f++) {
      const start = f * NORM_FRAME;
      const end = Math.min(length, start + NORM_FRAME);
      const span = end - start;
      const cur = smooth[f];
      for (let i = start; i < end; i++) {
        const gain = prev + ((cur - prev) * (i - start + 1)) / span;
        out[i] = Math.max(-1, Math.min(1, ch[i] * gain));
      }
      prev = cur;
    }
    return out;
  });
}

export function downmixMono(channels: Float32Array[]): Float32Array[] {
  if (channels.length === 1) return channels;
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i];
  for (let i = 0; i < out.length; i++) out[i] /= channels.length;
  return [out];
}

/** Slices `[startMs, endMs)` and fades only the edges the cut moved. */
export function trimChannels(
  channels: Float32Array[],
  { startMs, endMs, fullMs }: { startMs: number; endMs: number; fullMs: number },
): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  const from = Math.min(length, Math.round(startMs * (CLIP_SAMPLE_RATE / 1000)));
  const to = Math.min(length, Math.round(endMs * (CLIP_SAMPLE_RATE / 1000)));
  const { fadeInMs, fadeOutMs } = trimEdgeFades({ startMs, endMs }, fullMs);
  const fadeIn = Math.round(fadeInMs * (CLIP_SAMPLE_RATE / 1000));
  const fadeOut = Math.round(fadeOutMs * (CLIP_SAMPLE_RATE / 1000));
  return channels.map((ch) => {
    const out = ch.slice(from, to);
    const n = out.length;
    for (let i = 0; i < Math.min(fadeIn, n); i++) out[i] *= i / fadeIn;
    for (let i = Math.max(0, n - fadeOut); i < n; i++) out[i] *= (n - i) / fadeOut;
    return out;
  });
}

/** What goes to the encoder for a profile: the 48 kHz channels and the CBR bitrate. */
export function processClip(channels: Float32Array[], profile: TranscodeProfile): { channels: Float32Array[]; kbps: number } {
  if (typeof profile === 'object') return { channels: downmixMono(trimChannels(channels, profile)), kbps: 96 };
  const capped = channels.map((ch) => ch.subarray(0, MAX_CLIP_DURATION_S * CLIP_SAMPLE_RATE));
  const normalized = normalize(capped);
  if (profile === 'soundboard') return { channels: downmixMono(normalized), kbps: 96 };
  return { channels: normalized.length > 2 ? downmixMono(normalized) : normalized, kbps: 192 };
}

const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const ENCODER_DELAY = 576;

function crc16(bytes: Uint8Array, end: number): number {
  let c = 0;
  for (let i = 0; i < end; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
  }
  return c;
}

/**
 * Prepends a CBR LAME "Info" frame so decoders trim the encoder delay and end
 * padding (raw LAME output decodes 1105 samples late and 1536 long in Chromium).
 * Its frames field counts AUDIO frames only: counting the info frame itself
 * defeats the end trim.
 */
export function withInfoFrame(mp3: Uint8Array, inputSamples: number): Uint8Array {
  const h = mp3.subarray(0, 4);
  const kbps = BITRATES[h[2] >> 4];
  const mono = h[3] >> 6 === 3;
  const frameLen = (padding: number): number => (144 * kbps * 1000) / CLIP_SAMPLE_RATE + padding;
  let frames = 0;
  for (let o = 0; o < mp3.length; frames++) o += frameLen((mp3[o + 2] >> 1) & 1);
  const size = frameLen(0);
  const f = new Uint8Array(size);
  f.set(h);
  f[2] &= ~0x02;
  const tag = 4 + (mono ? 17 : 32);
  let o = tag;
  const ascii = (s: string): void => {
    for (const ch of s) f[o++] = ch.charCodeAt(0);
  };
  const u32 = (v: number): void => {
    f[o++] = v >>> 24;
    f[o++] = (v >>> 16) & 255;
    f[o++] = (v >>> 8) & 255;
    f[o++] = v & 255;
  };
  const total = size + mp3.length;
  ascii('Info');
  u32(0x0f);
  u32(frames);
  u32(total);
  for (let i = 0; i < 100; i++) f[o++] = Math.floor((i * 256) / 100);
  u32(0);
  ascii('LAME3.100');
  f[o++] = 0x01;
  f[o++] = 0;
  o += 8;
  f[o++] = 0;
  f[o++] = Math.min(kbps, 255);
  const pad = frames * 1152 - ENCODER_DELAY - inputSamples;
  if (pad < 0 || pad > 4095) throw new Error(`end padding ${pad} out of range`);
  f[o++] = ENCODER_DELAY >> 4;
  f[o++] = ((ENCODER_DELAY & 15) << 4) | (pad >> 8);
  f[o++] = pad & 255;
  o += 4;
  u32(total);
  o += 2;
  const crc = crc16(f, o); // everything before the CRC field itself (190 bytes in stereo)
  f[o++] = crc >> 8;
  f[o++] = crc & 255;
  if (o !== tag + 156) throw new Error('Info frame layout mismatch');
  const out = new Uint8Array(total);
  out.set(f);
  out.set(mp3, size);
  return out;
}

const ENCODE_CHUNK = 48000;

export async function encodeMp3(
  channels: Float32Array[],
  kbps: number,
  wasm: WebAssembly.Module | Uint8Array,
): Promise<Uint8Array> {
  const encoder = await createEncoder('audio/mpeg', wasm);
  encoder.configure({
    channels: channels.length as 1 | 2,
    sampleRate: CLIP_SAMPLE_RATE,
    bitrate: kbps as 96 | 192,
    outputSampleRate: CLIP_SAMPLE_RATE,
  });
  const samples = channels[0].length;
  const parts: Uint8Array[] = [];
  for (let i = 0; i < samples; i += ENCODE_CHUNK) {
    // The encoder owns the returned view and overwrites it on the next call.
    parts.push(encoder.encode(channels.map((ch) => ch.subarray(i, i + ENCODE_CHUNK))).slice());
  }
  parts.push(encoder.finalize().slice());
  const mp3 = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    mp3.set(p, at);
    at += p.length;
  }
  return withInfoFrame(mp3, samples);
}
