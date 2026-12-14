import { useSyncExternalStore } from 'react';
import { createModuleStore } from './moduleStore';

// setInterval, NOT requestAnimationFrame: rAF is tied to compositor frames,
// which stop when the window is minimized, so a rAF-driven VAD freezes in the
// background and voice drops out. ~20 ms also matches the Opus frame and caps
// the work below the display refresh rate.
const INTERVAL_MS = 20;

/**
 * The mic's analyser, which sits on the gain node BEFORE the transmit gate, so
 * it carries the live signal even while the gate is closed (the gated output
 * would only ever be silent and the gate could never open). lib/localCapture.ts is
 * the only writer.
 */
const analyser = createModuleStore<AnalyserNode | null>(null);
const levelListeners = new Set<(rms: number) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let samples = new Uint8Array(0);

export const readMicAnalyser = analyser.read;

export function useMicAnalyser(): AnalyserNode | null {
  return useSyncExternalStore(analyser.subscribe, readMicAnalyser);
}

/** RMS (0..1) of the analyser's current time-domain frame; `buf` is reused by the caller. */
export function rmsOf(node: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  node.getByteTimeDomainData(buf);
  let sumSquares = 0;
  for (let i = 0; i < buf.length; i++) {
    const centered = (buf[i] - 128) / 128;
    sumSquares += centered * centered;
  }
  return Math.sqrt(sumSquares / buf.length);
}

function tick(): void {
  const node = analyser.read();
  if (!node) return;
  if (samples.length !== node.fftSize) samples = new Uint8Array(node.fftSize);
  const rms = rmsOf(node, samples);
  for (const listener of levelListeners) listener(rms);
}

/** The one loop runs only while something listens AND there is an analyser to read. */
function syncLoop(): void {
  const wanted = analyser.read() !== null && levelListeners.size > 0;
  if (wanted && timer === null) timer = setInterval(tick, INTERVAL_MS);
  else if (!wanted && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

export function setMicAnalyser(node: AnalyserNode | null): void {
  analyser.write(node);
  syncLoop();
}

/** Calls `listener` with the mic's RMS (0..1) every tick; one read serves every listener. */
export function subscribeMicLevel(listener: (rms: number) => void): () => void {
  levelListeners.add(listener);
  syncLoop();
  return () => {
    levelListeners.delete(listener);
    syncLoop();
  };
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetMicLevel(): void {
  levelListeners.clear();
  setMicAnalyser(null);
  syncLoop();
}
