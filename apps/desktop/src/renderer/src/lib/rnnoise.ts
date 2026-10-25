import workletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

/** The caller keeps the node for the app's life: the package's destroy() posts to a processor port that is never started. */
export async function createRnnoiseNode(ctx: AudioContext): Promise<AudioWorkletNode> {
  const [, wasmBinary] = await Promise.all([
    ctx.audioWorklet.addModule(workletUrl),
    fetch(wasmUrl).then((res) => res.arrayBuffer()),
  ]);
  // Dynamic: the package extends AudioWorkletNode at import (absent in jsdom) and stays out of the startup bundle.
  const { RnnoiseWorkletNode } = await import('@sapphi-red/web-noise-suppressor');
  const node = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
  // A mono downmix in: it cleans channel 0 only, and its output takes the input's count, so a stereo mic came out left-only.
  node.channelCount = 1;
  node.channelCountMode = 'explicit';
  return node;
}
