import type { SfxType } from './sfx';

export interface Layer {
  wave?: 'sine' | 'triangle' | 'noise'; // default sine
  freq?: number; // Hz; omitted for noise
  to?: number; // Hz, exponential slide target
  glide?: number; // s, slide length; default dur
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

export const REVERB_MIX = 1.2;
export const REVERB_SIZE = 1.6; // s, tail to -60 dB
export const REVERB_DAMP = 9000; // Hz
export const ECHO_TIME = 0.22; // s
export const ECHO_FEEDBACK = 0.25;
// The shared echo feeds the reverb at one fixed send; the design tool fed it per cue, and the four echo cues average 0.57.
export const ECHO_TO_VERB = 0.57;
export const BRIGHT_DB = 1.5;
export const VARY_CENTS = 18;

// Struck glass bar overtones.
const GLASS: [number, number][] = [[2.76, 0.18], [5.4, 0.06]];

// Each `gain` is the cue's loudness match measured in the Cue Lab (K-weighted loudest 50 ms, target -15.5 dB plus the cue's level), so retuning a cue means re-measuring it there.
export const RECIPES: Record<SfxType, CueRecipe> = {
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
