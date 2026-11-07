import type { SfxSet } from '@chickadee/shared';
import type { SfxType } from './sfx';

export interface Layer {
  wave?: 'sine' | 'triangle' | 'square' | 'pulse' | 'noise'; // default sine
  duty?: number; // pulse width 0..1; default 0.25
  crush?: number; // bits, quantized after the envelope
  freq?: number; // Hz; omitted for noise
  to?: number; // Hz, exponential slide target
  glide?: number; // s, slide length; default dur
  scoop?: number; // cents flat at onset, sliding up to freq in 35 ms
  harm?: [number, number][]; // [ratio, gain] extra sine partials
  uni?: [number, number]; // [voices, cents] detuned copies spread across stereo
  vib?: [number, number]; // [rate Hz, depth cents]
  pan?: number; // -1..1
  lp?: [number, number?]; // [start Hz, end Hz] lowpass swept over the note
  bp?: [number, number, number]; // [start Hz, end Hz or 0, Q] bandpass
  at?: number; // s, start offset
  attack?: number; // s
  hold?: number; // s
  dur: number; // s: attack + hold + exponential decay
  peak: number;
}

export interface CueRecipe {
  gain: number;
  verb?: number;
  echo?: number;
  vary?: boolean;
  layers: Layer[];
}

export interface CueSet {
  reverbMix: number;
  reverbSize: number; // s, tail to -60 dB
  reverbDamp: number; // Hz
  echoTime: number; // s
  echoFeedback: number;
  // The shared echo feeds the reverb at one fixed send; the Cue Lab fed it each cue's own, so this is the mean of verb x reverbMix over the set's echo cues.
  echoToVerb: number;
  brightDb: number;
  recipes: Record<SfxType, CueRecipe>;
}

export const VARY_CENTS = 18;

/** Fourier coefficients of a pulse wave, for `createPeriodicWave`. */
export function pulseCoefficients(duty: number): [Float32Array, Float32Array] {
  const N = 64;
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let n = 1; n < N; n++) {
    re[n] = Math.sin(2 * Math.PI * n * duty) / (Math.PI * n);
    im[n] = (1 - Math.cos(2 * Math.PI * n * duty)) / (Math.PI * n);
  }
  return [re, im];
}

const crushCurves = new Map<number, Float32Array<ArrayBuffer>>();
/** A `WaveShaperNode` curve quantizing -1..1 to `bits`. */
export function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  let cv = crushCurves.get(bits);
  if (!cv) {
    const lv = 2 ** bits / 2;
    cv = new Float32Array(4097);
    for (let i = 0; i < cv.length; i++) cv[i] = Math.round((i / 2048 - 1) * lv) / lv;
    crushCurves.set(bits, cv);
  }
  return cv;
}

// Struck glass bar overtones.
const GLASS: [number, number][] = [[2.76, 0.18], [5.4, 0.06]];

const AURORA: Record<SfxType, CueRecipe> = {
  'join': { gain: 0.9022, verb: 0.45, echo: 0.1, layers: [
    { freq: 987.77, harm: GLASS, attack: 0.003, dur: 0.6, peak: 0.28 },
    { freq: 1318.51, harm: GLASS, at: 0.1, attack: 0.003, dur: 0.9, peak: 0.3 },
    { freq: 659.25, uni: [3, 6], attack: 0.15, dur: 0.9, peak: 0.08 },
  ] },
  'leave': { gain: 0.9728, verb: 0.45, layers: [
    { freq: 830.61, harm: GLASS, attack: 0.003, dur: 0.5, peak: 0.24 },
    { freq: 659.25, harm: GLASS, at: 0.12, attack: 0.003, dur: 0.6, peak: 0.2 },
  ] },
  'space-join': { gain: 1.501, verb: 0.6, echo: 0.1, layers: [
    { wave: 'triangle', freq: 164.81, uni: [3, 6], lp: [400, 1600], attack: 0.25, dur: 1.4, peak: 0.14 },
    { freq: 493.88, uni: [3, 7], at: 0.05, attack: 0.25, dur: 1.3, peak: 0.08 },
    { freq: 1318.51, harm: GLASS, pan: -0.4, at: 0.2, attack: 0.003, dur: 0.7, peak: 0.2 },
    { freq: 1661.22, harm: GLASS, pan: 0.3, at: 0.32, attack: 0.003, dur: 0.7, peak: 0.18 },
    { freq: 1975.53, harm: GLASS, pan: -0.2, at: 0.44, attack: 0.003, dur: 0.7, peak: 0.16 },
    { freq: 2637.02, harm: GLASS, pan: 0.4, at: 0.56, attack: 0.003, dur: 0.7, peak: 0.12 },
  ] },
  'space-leave': { gain: 1.021, verb: 0.6, layers: [
    { wave: 'triangle', freq: 164.81, uni: [3, 6], lp: [1600, 300], attack: 0.05, dur: 1.2, peak: 0.14 },
    { freq: 987.77, harm: GLASS, attack: 0.003, dur: 0.6, peak: 0.2 },
    { freq: 830.61, harm: GLASS, at: 0.12, attack: 0.003, dur: 0.6, peak: 0.2 },
    { freq: 659.25, harm: GLASS, at: 0.24, attack: 0.003, dur: 0.6, peak: 0.2 },
  ] },
  'mute': { gain: 0.8939, verb: 0.1, vary: true, layers: [
    { freq: 2637.02, attack: 0.001, dur: 0.03, peak: 0.12 },
    { freq: 659.25, to: 329.63, glide: 0.06, harm: GLASS, attack: 0.002, dur: 0.12, peak: 0.35 },
  ] },
  'unmute': { gain: 0.8988, verb: 0.1, vary: true, layers: [
    { freq: 2637.02, attack: 0.001, dur: 0.03, peak: 0.12 },
    { freq: 329.63, to: 659.25, glide: 0.06, harm: GLASS, attack: 0.002, dur: 0.12, peak: 0.35 },
  ] },
  'mute-other': { gain: 1.059, vary: true, layers: [
    { freq: 987.77, harm: GLASS, attack: 0.003, dur: 0.07, peak: 0.3 },
    { freq: 739.99, harm: GLASS, at: 0.07, attack: 0.003, dur: 0.09, peak: 0.3 },
  ] },
  'chat': { gain: 0.5980, verb: 0.3, vary: true, layers: [
    { freq: 1661.22, harm: GLASS, attack: 0.003, dur: 0.25, peak: 0.3 },
  ] },
  'chat-mention': { gain: 0.6467, verb: 0.3, echo: 0.1, layers: [
    { freq: 1318.51, harm: GLASS, attack: 0.003, dur: 0.2, peak: 0.28 },
    { freq: 1975.53, harm: GLASS, at: 0.09, attack: 0.003, dur: 0.5, peak: 0.3 },
  ] },
  'deafen': { gain: 0.9179, verb: 0.25, layers: [
    { wave: 'triangle', freq: 329.63, uni: [3, 8], lp: [3000, 200], attack: 0.01, dur: 0.35, peak: 0.22 },
    { freq: 1318.51, harm: GLASS, attack: 0.003, dur: 0.15, peak: 0.12 },
  ] },
  'undeafen': { gain: 0.8438, verb: 0.25, layers: [
    { wave: 'triangle', freq: 329.63, uni: [3, 8], lp: [200, 3000], attack: 0.1, dur: 0.35, peak: 0.22 },
    { freq: 1318.51, harm: GLASS, at: 0.1, attack: 0.003, dur: 0.2, peak: 0.12 },
  ] },
  'transmit-open': { gain: 1.058, vary: true, layers: [
    { freq: 2637.02, harm: [[2.76, 0.15]], attack: 0.001, dur: 0.04, peak: 0.14 },
  ] },
  'transmit-close': { gain: 1.050, vary: true, layers: [
    { freq: 1975.53, harm: [[2.76, 0.15]], attack: 0.001, dur: 0.04, peak: 0.14 },
  ] },
  'ptt-blocked': { gain: 0.8140, vary: true, layers: [
    { freq: 246.94, harm: GLASS, lp: [1200], attack: 0.002, dur: 0.07, peak: 0.4 },
    { freq: 246.94, harm: GLASS, lp: [1200], at: 0.085, attack: 0.002, dur: 0.07, peak: 0.4 },
  ] },
  'kicked': { gain: 0.6383, verb: 0.5, layers: [
    { freq: 164.81, to: 82.41, glide: 0.3, attack: 0.002, dur: 0.5, peak: 0.4 },
    { wave: 'triangle', freq: 329.63, to: 311, uni: [3, 15], lp: [2000, 300], attack: 0.02, dur: 0.8, peak: 0.16 },
    { freq: 1046.5, harm: GLASS, attack: 0.003, dur: 0.7, peak: 0.12 },
  ] },
  'locked': { gain: 0.8703, verb: 0.25, layers: [
    { wave: 'noise', bp: [3000, 0, 4], attack: 0.001, dur: 0.02, peak: 0.2 },
    { freq: 1318.51, to: 659.25, glide: 0.05, harm: GLASS, attack: 0.002, dur: 0.2, peak: 0.3 },
  ] },
  'unlocked': { gain: 0.9282, verb: 0.25, layers: [
    { wave: 'noise', bp: [3000, 0, 4], attack: 0.001, dur: 0.02, peak: 0.2 },
    { freq: 659.25, to: 1318.51, glide: 0.05, harm: GLASS, attack: 0.002, dur: 0.2, peak: 0.3 },
  ] },
  'chat-unlocked': { gain: 0.7113, verb: 0.4, layers: [
    { freq: 2637.02, attack: 0.001, dur: 0.02, peak: 0.12 },
    { freq: 2217.46, at: 0.05, attack: 0.001, dur: 0.02, peak: 0.12 },
    { freq: 1318.51, harm: GLASS, at: 0.12, attack: 0.003, dur: 0.4, peak: 0.24 },
    { freq: 1975.53, harm: GLASS, at: 0.22, attack: 0.003, dur: 0.5, peak: 0.24 },
  ] },
  'ownership': { gain: 0.9621, verb: 0.55, echo: 0.15, layers: [
    { freq: 329.63, uni: [3, 7], attack: 0.2, dur: 1.2, peak: 0.1 },
    { freq: 659.25, harm: GLASS, pan: -0.3, attack: 0.003, dur: 0.35, peak: 0.2 },
    { freq: 987.77, harm: GLASS, pan: 0.3, at: 0.08, attack: 0.003, dur: 0.35, peak: 0.2 },
    { freq: 1318.51, harm: GLASS, pan: -0.2, at: 0.16, attack: 0.003, dur: 0.35, peak: 0.2 },
    { freq: 1661.22, harm: GLASS, pan: 0.2, at: 0.24, attack: 0.003, dur: 0.35, peak: 0.2 },
    { freq: 1975.53, harm: GLASS, at: 0.32, attack: 0.003, dur: 1, peak: 0.2 },
  ] },
  'spotlight-claim': { gain: 0.5743, verb: 0.45, layers: [
    { wave: 'noise', bp: [1500, 8000, 2], attack: 0.1, dur: 0.18, peak: 0.12 },
    { freq: 987.77, uni: [3, 6], attack: 0.1, dur: 0.5, peak: 0.08 },
    { freq: 1975.53, harm: GLASS, at: 0.1, attack: 0.003, dur: 0.6, peak: 0.26 },
  ] },
  'spotlight-lose': { gain: 0.6365, verb: 0.45, layers: [
    { wave: 'noise', bp: [8000, 1500, 2], attack: 0.05, dur: 0.18, peak: 0.12 },
    { freq: 987.77, harm: GLASS, at: 0.05, attack: 0.003, dur: 0.5, peak: 0.24 },
  ] },
  'screen-share-start': { gain: 0.8152, verb: 0.35, layers: [
    { freq: 659.25, to: 1318.51, glide: 0.12, uni: [3, 8], attack: 0.05, dur: 0.3, peak: 0.15 },
    { freq: 1318.51, harm: GLASS, at: 0.12, attack: 0.003, dur: 0.4, peak: 0.2 },
  ] },
  'screen-share-stop': { gain: 0.8541, verb: 0.35, layers: [
    { freq: 1318.51, to: 659.25, glide: 0.12, uni: [3, 8], attack: 0.05, dur: 0.3, peak: 0.15 },
    { freq: 659.25, harm: GLASS, at: 0.12, attack: 0.003, dur: 0.4, peak: 0.2 },
  ] },
  'transfer-done': { gain: 0.6120, verb: 0.35, layers: [
    { freq: 1318.51, harm: GLASS, attack: 0.003, dur: 0.15, peak: 0.22 },
    { freq: 1975.53, harm: GLASS, at: 0.07, attack: 0.003, dur: 0.15, peak: 0.22 },
    { freq: 2637.02, harm: GLASS, at: 0.14, attack: 0.003, dur: 0.5, peak: 0.22 },
  ] },
  'transfer-failed': { gain: 0.7587, verb: 0.3, layers: [
    { freq: 493.88, harm: GLASS, attack: 0.003, dur: 0.3, peak: 0.3 },
    { freq: 466.16, harm: GLASS, at: 0.14, attack: 0.003, dur: 0.4, peak: 0.3 },
  ] },
  'shared-folder-download': { gain: 0.6487, verb: 0.35, layers: [
    { freq: 987.77, harm: GLASS, attack: 0.003, dur: 0.2, peak: 0.22 },
    { freq: 830.61, harm: GLASS, at: 0.09, attack: 0.003, dur: 0.35, peak: 0.22 },
  ] },
  'connection-warn': { gain: 0.6807, verb: 0.3, layers: [
    { freq: 1318.51, harm: GLASS, vib: [8, 30], attack: 0.01, hold: 0.05, dur: 0.3, peak: 0.2 },
    { freq: 1108.73, harm: GLASS, vib: [8, 30], at: 0.18, attack: 0.01, hold: 0.05, dur: 0.3, peak: 0.2 },
  ] },
  'connection-lost': { gain: 0.8339, verb: 0.45, layers: [
    { freq: 1318.51, to: 329.63, glide: 0.5, harm: GLASS, attack: 0.003, dur: 0.6, peak: 0.25 },
    { wave: 'triangle', freq: 164.81, uni: [2, 20], lp: [1500, 300], attack: 0.01, dur: 0.6, peak: 0.15 },
  ] },
  'connection-restored': { gain: 0.7879, verb: 0.4, layers: [
    { freq: 659.25, harm: GLASS, attack: 0.003, dur: 0.2, peak: 0.24 },
    { freq: 987.77, harm: GLASS, at: 0.09, attack: 0.003, dur: 0.5, peak: 0.24 },
    { freq: 659.25, uni: [3, 6], attack: 0.1, dur: 0.5, peak: 0.07 },
  ] },
  'watch-start': { gain: 0.6416, verb: 0.35, echo: 0.1, layers: [
    { freq: 554.37, uni: [3, 6], attack: 0.06, dur: 0.45, peak: 0.07 },
    { freq: 1108.73, harm: GLASS, attack: 0.003, dur: 0.25, peak: 0.26 },
    { freq: 1661.22, harm: GLASS, at: 0.07, attack: 0.003, dur: 0.5, peak: 0.28 },
  ] },
  'watch-stop': { gain: 0.8293, verb: 0.35, layers: [
    { freq: 1661.22, harm: GLASS, attack: 0.003, dur: 0.2, peak: 0.24 },
    { freq: 1108.73, harm: GLASS, at: 0.07, attack: 0.003, dur: 0.4, peak: 0.24 },
  ] },
  'file-offer': { gain: 0.8507, verb: 0.35, echo: 0.15, layers: [
    { freq: 1318.51, harm: GLASS, attack: 0.003, dur: 0.1, peak: 0.26 },
    { freq: 1318.51, harm: GLASS, at: 0.11, attack: 0.003, dur: 0.1, peak: 0.26 },
    { freq: 1479.98, harm: GLASS, at: 0.22, attack: 0.003, dur: 0.5, peak: 0.28 },
  ] },
  'camera-on': { gain: 0.8732, verb: 0.3, layers: [
    { freq: 830.61, to: 1661.22, glide: 0.08, uni: [3, 8], attack: 0.03, dur: 0.2, peak: 0.14 },
    { freq: 1661.22, harm: GLASS, at: 0.08, attack: 0.003, dur: 0.25, peak: 0.2 },
  ] },
  'camera-off': { gain: 1.006, verb: 0.3, layers: [
    { freq: 1661.22, to: 830.61, glide: 0.08, uni: [3, 8], attack: 0.03, dur: 0.2, peak: 0.14 },
    { freq: 830.61, harm: GLASS, at: 0.08, attack: 0.003, dur: 0.25, peak: 0.2 },
  ] },
  'peer-camera-on': { gain: 0.8078, verb: 0.15, vary: true, layers: [
    { wave: 'noise', bp: [5000, 0, 3], attack: 0.001, dur: 0.012, peak: 0.18 },
    { wave: 'noise', bp: [3500, 0, 3], at: 0.035, attack: 0.001, dur: 0.012, peak: 0.18 },
    { freq: 1661.22, harm: GLASS, at: 0.035, attack: 0.003, dur: 0.12, peak: 0.16 },
  ] },
  'peer-camera-off': { gain: 0.8439, verb: 0.15, vary: true, layers: [
    { wave: 'noise', bp: [5000, 0, 3], attack: 0.001, dur: 0.012, peak: 0.18 },
    { wave: 'noise', bp: [3500, 0, 3], at: 0.035, attack: 0.001, dur: 0.012, peak: 0.18 },
    { freq: 1108.73, harm: GLASS, at: 0.035, attack: 0.003, dur: 0.12, peak: 0.16 },
  ] },
};

const pl = (freq: number, at: number, dur: number, peak: number, duty = 0.25, hold = dur * 0.5): Layer =>
  ({ wave: 'pulse', duty, freq, at, attack: 0.002, hold: Math.round(hold * 1000) / 1000, dur, peak });
const tri = (freq: number, at: number, dur: number, peak: number): Layer =>
  ({ wave: 'triangle', freq, at, attack: 0.002, hold: Math.round(dur * 400) / 1000, dur, peak });

const ARCADE: Record<SfxType, CueRecipe> = {
  'join': { gain: 1.05, verb: 0.2, layers: [pl(587.33, 0, 0.06, 0.14), pl(739.99, 0.05, 0.06, 0.14), pl(880, 0.1, 0.06, 0.14), pl(1174.66, 0.15, 0.25, 0.14, 0.25, 0.08), tri(293.66, 0.15, 0.25, 0.3)] },
  'leave': { gain: 1.732, verb: 0.2, layers: [pl(880, 0, 0.07, 0.13), pl(739.99, 0.06, 0.07, 0.13), pl(587.33, 0.12, 0.18, 0.13, 0.25, 0.06)] },
  'space-join': { gain: 0.841, verb: 0.25, echo: 0.15, layers: [pl(587.33, 0, 0.1, 0.11, 0.5), pl(880, 0.1, 0.1, 0.11, 0.5), pl(1174.66, 0.2, 0.1, 0.11, 0.5), pl(1479.98, 0.3, 0.35, 0.11, 0.5, 0.15), pl(739.99, 0.3, 0.35, 0.07, 0.25, 0.15), tri(293.66, 0, 0.18, 0.28), tri(146.83, 0.3, 0.35, 0.3)] },
  'space-leave': { gain: 0.7353, verb: 0.25, layers: [pl(1174.66, 0, 0.1, 0.1, 0.5), pl(880, 0.1, 0.1, 0.1, 0.5), pl(739.99, 0.2, 0.1, 0.1, 0.5), pl(587.33, 0.3, 0.3, 0.1, 0.5, 0.1), tri(146.83, 0.3, 0.3, 0.28)] },
  'mute': { gain: 2.041, vary: true, layers: [{ wave: 'pulse', duty: 0.125, freq: 587.33, to: 146.83, glide: 0.05, attack: 0.001, hold: 0.03, dur: 0.07, peak: 0.16 }] },
  'unmute': { gain: 1.967, vary: true, layers: [{ wave: 'pulse', duty: 0.125, freq: 293.66, to: 1174.66, glide: 0.05, attack: 0.001, hold: 0.03, dur: 0.07, peak: 0.16 }] },
  'deafen': { gain: 0.4984, verb: 0.1, layers: [
    { wave: 'triangle', freq: 587.33, to: 73.42, glide: 0.15, attack: 0.002, hold: 0.08, dur: 0.18, peak: 0.4 },
    { wave: 'noise', crush: 4, lp: [3000, 500], attack: 0.001, dur: 0.1, peak: 0.2 },
  ] },
  'undeafen': { gain: 0.4305, verb: 0.1, layers: [
    { wave: 'triangle', freq: 73.42, to: 587.33, glide: 0.15, attack: 0.002, hold: 0.08, dur: 0.18, peak: 0.4 },
    { wave: 'noise', crush: 4, lp: [5000, 1500], at: 0.12, attack: 0.001, dur: 0.06, peak: 0.15 },
  ] },
  'transmit-open': { gain: 1.447, vary: true, layers: [pl(1174.66, 0, 0.025, 0.12, 0.125, 0.015)] },
  'transmit-close': { gain: 1.336, vary: true, layers: [pl(880, 0, 0.025, 0.12, 0.125, 0.015)] },
  'ptt-blocked': { gain: 0.5308, vary: true, layers: [
    { wave: 'square', freq: 110, attack: 0.001, hold: 0.03, dur: 0.06, peak: 0.2 },
    { wave: 'square', freq: 110, at: 0.08, attack: 0.001, hold: 0.03, dur: 0.06, peak: 0.2 },
    { wave: 'noise', crush: 3, lp: [1500], attack: 0.001, dur: 0.03, peak: 0.15 },
  ] },
  'mute-other': { gain: 0.4862, vary: true, layers: [tri(220, 0, 0.05, 0.45), tri(146.83, 0.06, 0.05, 0.45)] },
  'chat': { gain: 1.459, verb: 0.1, vary: true, layers: [pl(880, 0, 0.03, 0.14, 0.25, 0.015), pl(1174.66, 0.035, 0.04, 0.14, 0.25, 0.02)] },
  'chat-mention': { gain: 1.572, verb: 0.15, echo: 0.2, layers: [pl(880, 0, 0.04, 0.13, 0.25, 0.02), pl(1108.73, 0.04, 0.04, 0.13, 0.25, 0.02), pl(1318.51, 0.08, 0.04, 0.13, 0.25, 0.02), pl(1760, 0.12, 0.2, 0.13, 0.25, 0.1)] },
  'chat-unlocked': { gain: 1.653, verb: 0.15, layers: [
    { wave: 'noise', crush: 4, bp: [3000, 0, 2], attack: 0.001, dur: 0.03, peak: 0.3 },
    { wave: 'noise', crush: 4, bp: [2200, 0, 2], at: 0.06, attack: 0.001, dur: 0.03, peak: 0.3 },
    pl(587.33, 0.12, 0.04, 0.12), pl(739.99, 0.16, 0.04, 0.12), pl(880, 0.2, 0.04, 0.12), pl(1174.66, 0.24, 0.25, 0.12, 0.25, 0.1),
  ] },
  'kicked': { gain: 1.048, verb: 0.2, layers: [
    { wave: 'noise', crush: 4, lp: [5000, 400], attack: 0.001, dur: 0.25, peak: 0.3 },
    { wave: 'square', freq: 440, to: 55, glide: 0.45, lp: [4000, 800], attack: 0.002, hold: 0.3, dur: 0.5, peak: 0.15 },
  ] },
  'locked': { gain: 0.8067, verb: 0.1, layers: [
    { wave: 'square', freq: 220, attack: 0.001, hold: 0.03, dur: 0.05, peak: 0.15 },
    { wave: 'square', freq: 110, at: 0.06, attack: 0.001, hold: 0.05, dur: 0.1, peak: 0.15 },
    { wave: 'noise', crush: 3, lp: [2000], attack: 0.001, dur: 0.04, peak: 0.2 },
  ] },
  'unlocked': { gain: 0.8738, verb: 0.1, layers: [
    { wave: 'square', freq: 110, attack: 0.001, hold: 0.03, dur: 0.05, peak: 0.15 },
    { wave: 'square', freq: 220, at: 0.06, attack: 0.001, hold: 0.05, dur: 0.1, peak: 0.15 },
    { wave: 'noise', crush: 3, lp: [3000], attack: 0.001, dur: 0.04, peak: 0.2 },
  ] },
  'ownership': { gain: 0.8123, verb: 0.25, echo: 0.2, layers: [
    ...[587.33, 659.25, 739.99, 783.99, 880, 987.77, 1108.73].map((f, i) => pl(f, Math.round(i * 35) / 1000, 0.035, 0.1, 0.5, 0.02)),
    pl(1174.66, 0.245, 0.3, 0.1, 0.5, 0.12), tri(293.66, 0.245, 0.3, 0.3),
  ] },
  'spotlight-claim': { gain: 1.681, verb: 0.2, echo: 0.2, layers: [{ wave: 'pulse', duty: 0.25, freq: 293.66, to: 1174.66, glide: 0.15, vib: [30, 50], attack: 0.002, hold: 0.1, dur: 0.18, peak: 0.12 }] },
  'spotlight-lose': { gain: 1.25, verb: 0.2, echo: 0.2, layers: [{ wave: 'pulse', duty: 0.25, freq: 1174.66, to: 293.66, glide: 0.15, vib: [30, 50], attack: 0.002, hold: 0.1, dur: 0.18, peak: 0.12 }] },
  'screen-share-start': { gain: 0.5681, verb: 0.15, layers: [pl(587.33, 0, 0.07, 0.11, 0.5), pl(880, 0.08, 0.15, 0.11, 0.5, 0.06), tri(293.66, 0, 0.2, 0.28)] },
  'screen-share-stop': { gain: 0.4928, verb: 0.15, layers: [pl(880, 0, 0.07, 0.11, 0.5), pl(587.33, 0.08, 0.15, 0.11, 0.5, 0.06), tri(220, 0, 0.2, 0.28)] },
  'transfer-done': { gain: 1.364, verb: 0.15, echo: 0.15, layers: [pl(1174.66, 0, 0.06, 0.12, 0.25, 0.04), pl(1760, 0.07, 0.3, 0.12, 0.25, 0.12)] },
  'transfer-failed': { gain: 1.073, verb: 0.15, layers: [pl(493.88, 0, 0.12, 0.12, 0.5, 0.08), pl(349.23, 0.13, 0.25, 0.12, 0.5, 0.1)] },
  'shared-folder-download': { gain: 1.69, verb: 0.15, layers: [pl(880, 0, 0.05, 0.1, 0.125, 0.03), pl(739.99, 0.06, 0.12, 0.1, 0.125, 0.05)] },
  'connection-warn': { gain: 1.226, verb: 0.1, layers: [pl(880, 0, 0.08, 0.1, 0.5, 0.06), pl(880, 0.16, 0.08, 0.1, 0.5, 0.06)] },
  'connection-lost': { gain: 1.346, verb: 0.2, layers: [
    { wave: 'square', freq: 587.33, to: 73.42, glide: 0.4, attack: 0.002, hold: 0.25, dur: 0.45, peak: 0.12 },
    { wave: 'noise', crush: 4, lp: [3000, 300], at: 0.3, attack: 0.001, dur: 0.25, peak: 0.2 },
  ] },
  'connection-restored': { gain: 1.477, verb: 0.15, layers: [pl(587.33, 0, 0.06, 0.12), pl(880, 0.06, 0.06, 0.12), pl(1174.66, 0.12, 0.2, 0.12, 0.25, 0.08)] },
  'watch-start': { gain: 0.6695, verb: 0.15, layers: [pl(880, 0, 0.06, 0.12, 0.5), pl(1318.51, 0.07, 0.2, 0.12, 0.5, 0.08), tri(220, 0, 0.25, 0.28)] },
  'watch-stop': { gain: 1.021, verb: 0.15, layers: [pl(1318.51, 0, 0.06, 0.12, 0.5), pl(880, 0.07, 0.15, 0.12, 0.5, 0.06)] },
  'file-offer': { gain: 0.9011, verb: 0.15, echo: 0.2, layers: [pl(880, 0, 0.04, 0.12, 0.25, 0.025), pl(880, 0.09, 0.04, 0.12, 0.25, 0.025), pl(1318.51, 0.18, 0.25, 0.12, 0.25, 0.1), tri(293.66, 0.18, 0.25, 0.28)] },
  'camera-on': { gain: 0.5970, verb: 0.1, layers: [pl(739.99, 0, 0.05, 0.11), pl(987.77, 0.055, 0.1, 0.11, 0.25, 0.04), tri(185, 0, 0.15, 0.28)] },
  'camera-off': { gain: 0.5102, verb: 0.1, layers: [pl(987.77, 0, 0.05, 0.11), pl(739.99, 0.055, 0.1, 0.11, 0.25, 0.04), tri(146.83, 0, 0.15, 0.28)] },
  'peer-camera-on': { gain: 1.786, vary: true, layers: [
    { wave: 'noise', crush: 4, bp: [4000, 0, 2], attack: 0.001, dur: 0.012, peak: 0.25 },
    { wave: 'noise', crush: 4, bp: [2800, 0, 2], at: 0.035, attack: 0.001, dur: 0.012, peak: 0.25 },
    pl(1479.98, 0.035, 0.03, 0.1, 0.125, 0.015),
  ] },
  'peer-camera-off': { gain: 1.634, vary: true, layers: [
    { wave: 'noise', crush: 4, bp: [4000, 0, 2], attack: 0.001, dur: 0.012, peak: 0.25 },
    { wave: 'noise', crush: 4, bp: [2800, 0, 2], at: 0.035, attack: 0.001, dur: 0.012, peak: 0.25 },
    pl(1174.66, 0.035, 0.03, 0.1, 0.125, 0.015),
  ] },
};

// Cantilever-bar modes: a tine clamped at one end.
const TINE: [number, number][] = [[6.27, 0.12], [17.55, 0.025]];
const tine = (freq: number, at: number, dur: number, peak: number, extra: Partial<Layer> = {}): Layer =>
  ({ wave: 'sine', freq, harm: TINE, scoop: 8, at, attack: 0.002, dur, peak, ...extra });
const tap = (at: number, peak: number, f = 1200): Layer =>
  ({ wave: 'noise', bp: [f, 0, 1.2], at, attack: 0.001, dur: 0.02, peak });
const rustle = (at: number, dur: number, peak: number, from: number, to: number): Layer =>
  ({ wave: 'noise', bp: [from, to, 0.7], at, attack: Math.round(dur * 400) / 1000, dur, peak });
const wood = (freq: number, at: number, peak: number, extra: Partial<Layer> = {}): Layer =>
  ({ wave: 'sine', freq, harm: [[2.57, 0.3]], at, attack: 0.001, dur: 0.06, peak, ...extra });

const KALIMBA: Record<SfxType, CueRecipe> = {
  'join': { gain: 1.056, verb: 0.3, echo: 0.1, layers: [tine(392, 0, 0.7, 0.3), tine(587.33, 0.09, 0.8, 0.3), tine(783.99, 0.18, 1, 0.26)] },
  'leave': { gain: 0.8544, verb: 0.3, layers: [tine(587.33, 0, 0.6, 0.26), tine(493.88, 0.1, 0.8, 0.24)] },
  'space-join': { gain: 1.167, verb: 0.4, echo: 0.15, layers: [
    rustle(0, 0.3, 0.08, 600, 2500),
    tine(196, 0.12, 1.2, 0.2),
    tine(392, 0.12, 0.9, 0.22, { pan: -0.3 }), tine(493.88, 0.2, 0.9, 0.22, { pan: 0.3 }), tine(587.33, 0.28, 0.9, 0.22, { pan: -0.2 }), tine(783.99, 0.36, 0.9, 0.22, { pan: 0.2 }), tine(987.77, 0.44, 0.9, 0.2),
  ] },
  'space-leave': { gain: 0.8037, verb: 0.4, layers: [
    rustle(0, 0.3, 0.08, 2500, 600),
    tine(587.33, 0.1, 0.9, 0.2), tine(493.88, 0.2, 0.9, 0.2), tine(392, 0.3, 0.9, 0.2), tine(196, 0.3, 1.1, 0.18),
  ] },
  'mute': { gain: 1.276, verb: 0.05, vary: true, layers: [tap(0, 0.3, 900), wood(293.66, 0, 0.35)] },
  'unmute': { gain: 1.273, verb: 0.05, vary: true, layers: [tap(0, 0.3, 1600), wood(587.33, 0, 0.35)] },
  'deafen': { gain: 1.07, verb: 0.15, layers: [rustle(0, 0.25, 0.15, 3000, 400), tine(196, 0, 0.4, 0.2, { lp: [1500, 300] })] },
  'undeafen': { gain: 1.067, verb: 0.15, layers: [rustle(0, 0.25, 0.15, 400, 3000), tine(392, 0.12, 0.5, 0.2)] },
  'transmit-open': { gain: 2.192, vary: true, layers: [tap(0, 0.3, 2500)] },
  'transmit-close': { gain: 2.729, vary: true, layers: [tap(0, 0.3, 1500)] },
  'ptt-blocked': { gain: 0.8107, vary: true, layers: [wood(196, 0, 0.4, { lp: [800] }), wood(196, 0.085, 0.4, { lp: [800] })] },
  'mute-other': { gain: 1.327, vary: true, layers: [tap(0, 0.2, 1200), wood(392, 0, 0.3), tap(0.07, 0.2, 900), wood(293.66, 0.07, 0.3)] },
  'chat': { gain: 0.7194, verb: 0.2, vary: true, layers: [tap(0, 0.08, 3500), tine(493.88, 0, 0.35, 0.3)] },
  'chat-mention': { gain: 0.8522, verb: 0.25, echo: 0.1, layers: [tap(0, 0.08, 3500), tine(587.33, 0, 0.3, 0.28), tine(783.99, 0.08, 0.6, 0.3)] },
  'chat-unlocked': { gain: 0.9285, verb: 0.3, layers: [rustle(0, 0.2, 0.1, 800, 3000), tine(392, 0.2, 0.5, 0.22), tine(493.88, 0.26, 0.5, 0.22), tine(587.33, 0.32, 0.6, 0.22)] },
  'kicked': { gain: 0.6774, verb: 0.35, layers: [
    tap(0, 0.25, 1400), tap(0.02, 0.2, 2600), tap(0.05, 0.25, 1800), tap(0.07, 0.2, 3000), tap(0.1, 0.22, 1200), tap(0.13, 0.18, 2200),
    { wave: 'sine', freq: 98, to: 82.41, glide: 0.2, attack: 0.002, dur: 0.4, peak: 0.4 },
    tine(220, 0.05, 0.7, 0.15), tine(233.08, 0.05, 0.7, 0.15),
  ] },
  'locked': { gain: 1.277, verb: 0.15, layers: [tap(0, 0.2, 1000), wood(392, 0, 0.35), wood(196, 0.05, 0.4)] },
  'unlocked': { gain: 1.233, verb: 0.15, layers: [tap(0, 0.2, 1400), wood(196, 0, 0.4), wood(392, 0.05, 0.35)] },
  'ownership': { gain: 0.8348, verb: 0.4, echo: 0.15, layers: [
    tine(392, 0, 0.4, 0.2), tine(493.88, 0.06, 0.4, 0.2), tine(587.33, 0.12, 0.4, 0.2), tine(783.99, 0.18, 0.4, 0.2), tine(987.77, 0.24, 0.4, 0.2), tine(1174.66, 0.3, 1.1, 0.2),
    tine(196, 0.3, 1.2, 0.2),
  ] },
  'spotlight-claim': { gain: 0.7277, verb: 0.3, layers: [rustle(0, 0.15, 0.1, 800, 4000), tine(783.99, 0.12, 0.6, 0.28)] },
  'spotlight-lose': { gain: 0.6568, verb: 0.3, layers: [rustle(0, 0.15, 0.1, 4000, 800), tine(587.33, 0.1, 0.5, 0.26)] },
  'screen-share-start': { gain: 0.7317, verb: 0.3, layers: [rustle(0, 0.25, 0.12, 500, 3500), tine(587.33, 0.2, 0.4, 0.24), tine(783.99, 0.28, 0.6, 0.24)] },
  'screen-share-stop': { gain: 0.6617, verb: 0.3, layers: [rustle(0, 0.25, 0.12, 3500, 500), tine(587.33, 0.2, 0.4, 0.24), tine(392, 0.28, 0.6, 0.24)] },
  'transfer-done': { gain: 0.7665, verb: 0.3, layers: [tine(392, 0, 0.3, 0.25), tine(587.33, 0.07, 0.3, 0.25), tine(783.99, 0.14, 0.7, 0.25)] },
  'transfer-failed': { gain: 0.8564, verb: 0.25, layers: [tine(493.88, 0, 0.3, 0.25, { lp: [2500, 800] }), tine(466.16, 0.13, 0.5, 0.25, { lp: [2500, 800] })] },
  'shared-folder-download': { gain: 0.7095, verb: 0.3, layers: [rustle(0, 0.2, 0.08, 1500, 3000), tine(587.33, 0.1, 0.4, 0.2)] },
  'connection-warn': { gain: 0.918, verb: 0.25, layers: [tine(440, 0, 0.4, 0.25, { vib: [6, 25] }), tine(392, 0.2, 0.4, 0.25, { vib: [6, 25] })] },
  'connection-lost': { gain: 0.9307, verb: 0.35, layers: [tine(587.33, 0, 0.6, 0.28, { to: 293.66, glide: 0.4 }), rustle(0.05, 0.3, 0.1, 2500, 400)] },
  'connection-restored': { gain: 0.753, verb: 0.3, layers: [tine(392, 0, 0.3, 0.25), tine(587.33, 0.08, 0.6, 0.27)] },
  'watch-start': { gain: 0.8038, verb: 0.3, layers: [rustle(0, 0.15, 0.08, 500, 2500), tine(440, 0.1, 0.35, 0.26), tine(659.25, 0.17, 0.6, 0.28)] },
  'watch-stop': { gain: 0.8853, verb: 0.3, layers: [rustle(0, 0.15, 0.08, 2500, 500), tine(659.25, 0.1, 0.3, 0.24), tine(440, 0.17, 0.5, 0.24)] },
  'file-offer': { gain: 1.015, verb: 0.3, echo: 0.1, layers: [tap(0, 0.2, 1100), wood(392, 0, 0.4), tap(0.11, 0.2, 1100), wood(392, 0.11, 0.4), tine(880, 0.22, 0.6, 0.28)] },
  'camera-on': { gain: 0.8634, verb: 0.2, layers: [rustle(0, 0.12, 0.1, 800, 3000), tine(493.88, 0.08, 0.2, 0.24), tine(659.25, 0.13, 0.35, 0.24)] },
  'camera-off': { gain: 0.7648, verb: 0.2, layers: [rustle(0, 0.12, 0.1, 3000, 800), tine(659.25, 0.08, 0.2, 0.24, { lp: [2500, 800] }), tine(493.88, 0.13, 0.35, 0.24, { lp: [2500, 800] })] },
  'peer-camera-on': { gain: 1.177, verb: 0.1, vary: true, layers: [tap(0, 0.25, 2800), tap(0.035, 0.25, 2000), tine(987.77, 0.035, 0.15, 0.12)] },
  'peer-camera-off': { gain: 1.114, verb: 0.1, vary: true, layers: [tap(0, 0.25, 2800), tap(0.035, 0.25, 2000), tine(587.33, 0.035, 0.15, 0.12)] },
};

// Each `gain` is the cue's loudness match measured in the Cue Lab (K-weighted loudest 50 ms, target -15.5 dB plus the cue's level), so retuning a cue means re-measuring it there.
export const CUE_SETS: Record<SfxSet, CueSet> = {
  aurora: { reverbMix: 1.2, reverbSize: 1.6, reverbDamp: 9000, echoTime: 0.22, echoFeedback: 0.25, echoToVerb: 0.52, brightDb: 1.5, recipes: AURORA },
  arcade: { reverbMix: 0.6, reverbSize: 0.5, reverbDamp: 8000, echoTime: 0.12, echoFeedback: 0.25, echoToVerb: 0.116, brightDb: 0, recipes: ARCADE },
  kalimba: { reverbMix: 0.7, reverbSize: 0.6, reverbDamp: 3500, echoTime: 0.2, echoFeedback: 0.2, echoToVerb: 0.231, brightDb: -1.5, recipes: KALIMBA },
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function expandLayers(layers: Layer[]): Layer[] {
  const out: Layer[] = [];
  for (const L of layers) {
    const base: Layer[] = [L];
    for (const [ratio, g] of L.harm ?? []) {
      base.push({
        ...L,
        harm: undefined,
        vib: undefined,
        uni: undefined,
        wave: 'sine',
        freq: L.freq! * ratio,
        to: L.to ? L.to * ratio : undefined,
        hold: 0,
        dur: L.dur / Math.sqrt(ratio),
        peak: L.peak * g,
      });
    }
    for (const b of base) {
      const n = b.uni ? b.uni[0] : 1;
      if (!b.uni || n <= 1 || b.wave === 'noise') {
        out.push(b);
        continue;
      }
      for (let v = 0; v < n; v++) {
        const k = (v / (n - 1)) * 2 - 1;
        const r = 2 ** ((k * b.uni[1]) / 1200);
        out.push({
          ...b,
          uni: undefined,
          freq: b.freq! * r,
          to: b.to ? b.to * r : undefined,
          pan: clamp((b.pan ?? 0) + k * 0.7, -1, 1),
          peak: b.peak / Math.sqrt(n),
        });
      }
    }
  }
  return out;
}
