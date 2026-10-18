import { useSyncExternalStore } from 'react';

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
let analyser: AnalyserNode | null = null;
const analyserListeners = new Set<() => void>();
const levelListeners = new Set<(rms: number) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let samples = new Uint8Array(0);

export function readMicAnalyser(): AnalyserNode | null {
  return analyser;
}

function subscribeMicAnalyser(listener: () => void): () => void {
  analyserListeners.add(listener);
  return () => {
    analyserListeners.delete(listener);
  };
}

export function useMicAnalyser(): AnalyserNode | null {
  return useSyncExternalStore(subscribeMicAnalyser, readMicAnalyser);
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
  if (!analyser) return;
  if (samples.length !== analyser.fftSize) samples = new Uint8Array(analyser.fftSize);
  const rms = rmsOf(analyser, samples);
  for (const listener of levelListeners) listener(rms);
}

/** The one loop runs only while something listens AND there is an analyser to read. */
function syncLoop(): void {
  const wanted = analyser !== null && levelListeners.size > 0;
  if (wanted && timer === null) timer = setInterval(tick, INTERVAL_MS);
  else if (!wanted && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

export function setMicAnalyser(node: AnalyserNode | null): void {
  if (node === analyser) return;
  analyser = node;
  syncLoop();
  for (const listener of analyserListeners) listener();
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
