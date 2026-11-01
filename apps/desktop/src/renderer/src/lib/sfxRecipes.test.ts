import { describe, expect, it } from 'vitest';
import { CUE_SETS, crushCurve, expandLayers, type Layer } from './sfxRecipes';

describe('CUE_SETS', () => {
  it('gives every set positive finite knobs and a positive gain per cue', () => {
    for (const set of Object.values(CUE_SETS)) {
      for (const k of ['reverbMix', 'reverbSize', 'reverbDamp', 'echoTime', 'echoFeedback', 'echoToVerb'] as const) {
        expect(set[k]).toBeGreaterThan(0);
      }
      expect(set.echoFeedback).toBeLessThan(1);
      expect(Number.isFinite(set.brightDb)).toBe(true);
      for (const r of Object.values(set.recipes)) expect(r.gain).toBeGreaterThan(0);
    }
  });

  it('gives every set the same cues', () => {
    const keys = Object.keys(CUE_SETS.aurora.recipes).sort();
    for (const set of Object.values(CUE_SETS)) expect(Object.keys(set.recipes).sort()).toEqual(keys);
  });
});

describe('crushCurve', () => {
  it('quantizes -1..1 to 2^bits steps', () => {
    const cv = crushCurve(4);
    expect(cv[0]).toBe(-1);
    expect(cv[cv.length - 1]).toBe(1);
    expect(new Set(cv).size).toBe(17);
  });
});

const cents = (c: number) => 2 ** (c / 1200);

describe('expandLayers', () => {
  it('spreads uni voices across detune, pan and peak', () => {
    const out = expandLayers([{ freq: 400, uni: [3, 6], dur: 1, peak: 0.6 }]);
    expect(out).toHaveLength(3);
    expect(out.map((v) => v.freq)).toEqual([400 * cents(-6), 400, 400 * cents(6)]);
    expect(out.map((v) => v.pan)).toEqual([-0.7, 0, 0.7]);
    for (const v of out) {
      expect(v.peak).toBeCloseTo(0.6 / Math.sqrt(3));
      expect(v.uni).toBeUndefined();
    }
  });

  it('offsets pan by the layer pan and clamps to +-1', () => {
    const out = expandLayers([{ freq: 400, uni: [3, 6], pan: 0.6, dur: 1, peak: 1 }]);
    expect(out[0].pan).toBeCloseTo(-0.1);
    expect(out[1].pan).toBe(0.6);
    expect(out[2].pan).toBe(1);
  });

  it('adds a plain sine partial per harm entry', () => {
    const L: Layer = { freq: 500, harm: [[4, 0.25]], vib: [8, 30], hold: 0.1, dur: 1, peak: 0.4 };
    const out = expandLayers([L]);
    expect(out).toHaveLength(2);
    const p = out[1];
    expect(p.wave).toBe('sine');
    expect(p.freq).toBe(2000);
    expect(p.dur).toBeCloseTo(0.5);
    expect(p.peak).toBeCloseTo(0.1);
    expect(p.hold).toBe(0);
    expect(p.vib).toBeUndefined();
    expect(p.harm).toBeUndefined();
  });

  it('unisons the base layer but not the partial', () => {
    const out = expandLayers([{ freq: 300, harm: [[2, 0.5]], uni: [3, 10], dur: 1, peak: 1 }]);
    expect(out).toHaveLength(4);
    expect(out.slice(0, 3).map((v) => v.freq)).toEqual([300 * cents(-10), 300, 300 * cents(10)]);
    expect(out[3].freq).toBe(600);
    expect(out[3].pan).toBeUndefined();
  });

  it('passes a noise layer with uni through unchanged', () => {
    const L: Layer = { wave: 'noise', bp: [3000, 0, 4], uni: [3, 6], dur: 0.1, peak: 0.2 };
    expect(expandLayers([L])).toEqual([L]);
  });

  it('scales the slide target with the partial ratio and the unison ratio', () => {
    const out = expandLayers([{ freq: 400, to: 200, harm: [[3, 1]], uni: [2, 12], dur: 1, peak: 1 }]);
    expect(out).toHaveLength(3);
    expect(out[0].to).toBeCloseTo(200 * cents(-12));
    expect(out[1].to).toBeCloseTo(200 * cents(12));
    expect(out[2].freq).toBe(1200);
    expect(out[2].to).toBe(600);
  });
});
