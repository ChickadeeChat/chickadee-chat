// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

it('denoises white noise one 480-sample frame per block', async () => {
  let Processor: new (o: unknown) => { denoise?: () => void; process(i: Float32Array[][], o: Float32Array[][]): boolean };
  const g = globalThis as Record<string, unknown>;
  g.AudioWorkletProcessor = class {
    port = {};
  };
  g.registerProcessor = (_name: string, cls: typeof Processor) => {
    Processor = cls;
  };
  await import('./rnnoiseProcessor.js');
  const wasmPath = createRequire(import.meta.url).resolve('@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm');
  const wasmBinary = readFileSync(wasmPath);
  const processor = new Processor!({ processorOptions: { wasmBinary } });
  while (!processor.denoise) await new Promise((r) => setTimeout(r, 5));

  let seed = 12345;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  let inSq = 0;
  let outSq = 0;
  for (let f = 0; f < 100; f++) {
    const input = new Float32Array(480).map(() => (rand() + rand() + rand() + rand() - 2) * 0.05);
    const output = new Float32Array(480);
    processor.process([[input]], [[output]]);
    for (const v of output) expect(Number.isFinite(v)).toBe(true);
    if (f >= 80) {
      inSq += rms(input) ** 2;
      outSq += rms(output) ** 2;
    }
  }
  expect(10 * Math.log10(outSq / inSq)).toBeLessThanOrEqual(-10);
});
