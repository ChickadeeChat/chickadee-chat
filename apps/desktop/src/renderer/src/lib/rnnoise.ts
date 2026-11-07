// no-inline: under 4 KB Vite would inline a data: URL, which the CSP's script-src 'self' refuses to addModule.
import workletUrl from './rnnoiseProcessor.js?url&no-inline';
import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

/** The caller keeps the node for the app's life, so toggling Strong never recompiles the wasm. */
export async function createRnnoiseNode(ctx: AudioContext): Promise<AudioWorkletNode> {
  if (ctx.renderQuantumSize !== 480) throw new Error(`RNNoise needs 480-sample render blocks, got ${ctx.renderQuantumSize}`);
  const [, wasmBinary] = await Promise.all([
    ctx.audioWorklet.addModule(workletUrl),
    fetch(wasmUrl).then((res) => res.arrayBuffer()),
  ]);
  const node = new AudioWorkletNode(ctx, 'chickadee-rnnoise', { processorOptions: { wasmBinary } });
  // A mono downmix in: it cleans channel 0 only, and its output takes the input's count, so a stereo mic came out left-only.
  node.channelCount = 1;
  node.channelCountMode = 'explicit';
  return node;
}
