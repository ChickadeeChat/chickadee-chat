import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SOUNDBOARD_TRIM_FADE_MS } from '@chickadee/shared';
import { encodeMp3, normalize, processClip, withInfoFrame } from './clipProcess';

const wasm = new Uint8Array(readFileSync(resolve(process.cwd(), '../../node_modules/wasm-media-encoders/wasm/mp3.wasm')));

const sine = (samples: number, amp: number, freq = 440): Float32Array =>
  Float32Array.from({ length: samples }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / 48000));
const peak = (a: Float32Array): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const msToSamples = (ms: number): number => ms * 48;

describe('normalize', () => {
  it('raises a quiet input toward a 0.95 peak', () => {
    const [out] = normalize([sine(192000, 0.2)]);
    expect(peak(out.subarray(86400, 96000))).toBeGreaterThan(0.9);
    expect(peak(out)).toBeLessThanOrEqual(1);
  });

  it('caps the gain at 10x', () => {
    const [out] = normalize([sine(96000, 0.01)]);
    expect(peak(out.subarray(38400, 57600))).toBeLessThan(0.101);
    expect(peak(out.subarray(38400, 57600))).toBeGreaterThan(0.09);
  });

  it('keeps silence finite and silent', () => {
    const [out] = normalize([new Float32Array(30000)]);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('measures the peak across all channels', () => {
    const quiet = sine(48000, 0.1);
    const loud = sine(48000, 0.5);
    const [a, b] = normalize([quiet, loud]);
    expect(peak(b.subarray(19200, 28800))).toBeLessThanOrEqual(1);
    expect(peak(a.subarray(19200, 28800)) / peak(b.subarray(19200, 28800))).toBeCloseTo(0.2, 1);
  });
});

describe('processClip', () => {
  it('averages stereo to mono at 96 kbps for the soundboard', () => {
    const left = new Float32Array(48000).fill(0.2);
    const right = new Float32Array(48000).fill(0.4);
    const { channels, kbps } = processClip([left, right], 'soundboard');
    expect(kbps).toBe(96);
    expect(channels).toHaveLength(1);
    const ratio = channels[0][24000] / normalize([left, right])[0][24000];
    expect(ratio).toBeCloseTo(1.5, 5);
  });

  it('caps the soundboard and cue profiles at 10 s', () => {
    const long = new Float32Array(48000 * 12).fill(0.1);
    expect(processClip([long], 'soundboard').channels[0]).toHaveLength(480000);
    expect(processClip([long], 'sfx').channels[0]).toHaveLength(480000);
  });

  it('keeps one or two channels for a cue at 192 kbps and averages more', () => {
    const ch = new Float32Array(4800).fill(0.1);
    expect(processClip([ch, ch], 'sfx')).toMatchObject({ kbps: 192, channels: { length: 2 } });
    expect(processClip([ch], 'sfx').channels).toHaveLength(1);
    expect(processClip([ch, ch, ch, ch], 'sfx').channels).toHaveLength(1);
  });

  describe('trim', () => {
    const full = new Float32Array(48000 * 2).fill(0.5);
    const fadeSamples = msToSamples(SOUNDBOARD_TRIM_FADE_MS);

    it('slices [start, end) without normalizing', () => {
      const { channels, kbps } = processClip([full], { startMs: 500, endMs: 1500, fullMs: 2000 });
      expect(kbps).toBe(96);
      expect(channels[0]).toHaveLength(48000);
      expect(channels[0][24000]).toBe(0.5);
    });

    it('fades only the edges the cut moved', () => {
      const mid = processClip([full], { startMs: 500, endMs: 1500, fullMs: 2000 }).channels[0];
      expect(mid[0]).toBe(0);
      expect(mid[fadeSamples]).toBe(0.5);
      expect(mid[mid.length - 1]).toBeLessThan(0.01);

      const head = processClip([full], { startMs: 0, endMs: 1000, fullMs: 2000 }).channels[0];
      expect(head[0]).toBe(0.5);
      expect(head[head.length - 1]).toBeLessThan(0.01);

      const tail = processClip([full], { startMs: 1000, endMs: 2000, fullMs: 2000 }).channels[0];
      expect(tail[0]).toBe(0);
      expect(tail[tail.length - 1]).toBe(0.5);
    });
  });
});

describe('encodeMp3 and withInfoFrame', () => {
  const pcm = (channels: number): Float32Array[] => Array.from({ length: channels }, () => sine(24000, 0.5));
  const ascii = (b: Uint8Array, at: number, len: number): string => String.fromCharCode(...b.subarray(at, at + len));
  const u32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

  it.each([
    ['mono', 1, 96, 21, 288],
    ['stereo', 2, 192, 36, 576],
  ])('lays out a %s Info frame', async (_n, channels, kbps, tagAt, frameSize) => {
    const mp3 = await encodeMp3(pcm(channels), kbps, wasm);
    expect(ascii(mp3, tagAt, 4)).toBe('Info');
    expect(ascii(mp3, tagAt + 120, 9)).toBe('LAME3.100');
    const audioFrames = (mp3.length - frameSize) / frameSize;
    expect(u32(mp3, tagAt + 8)).toBe(audioFrames);
    expect(u32(mp3, tagAt + 12)).toBe(mp3.length);

    const delayAt = tagAt + 120 + 21;
    const delay = (mp3[delayAt] << 4) | (mp3[delayAt + 1] >> 4);
    const padding = ((mp3[delayAt + 1] & 15) << 8) | mp3[delayAt + 2];
    expect(delay).toBe(576);
    expect(padding).toBe(audioFrames * 1152 - 576 - 24000);

    let crc = 0;
    for (let i = 0; i < tagAt + 154; i++) {
      crc ^= mp3[i];
      for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
    expect((mp3[tagAt + 154] << 8) | mp3[tagAt + 155]).toBe(crc);
  });

  it('rejects an end padding outside the 12-bit field', () => {
    const mp3 = new Uint8Array(288 * 3);
    for (let o = 0; o < mp3.length; o += 288) mp3.set([0xff, 0xfb, 0x70, 0xc4], o);
    expect(() => withInfoFrame(mp3, 10_000)).toThrow(/padding/);
  });

  it('is byte-identical for identical PCM', async () => {
    const a = await encodeMp3(pcm(1), 96, wasm);
    const b = await encodeMp3(pcm(1), 96, wasm);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
