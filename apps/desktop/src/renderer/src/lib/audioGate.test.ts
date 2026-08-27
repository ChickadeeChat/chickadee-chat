import { describe, it, expect } from 'vitest';
import {
  GATE_THRESHOLD_MIN,
  GATE_THRESHOLD_MAX,
  DEFAULT_VAD_THRESHOLD,
  METER_FULL_SCALE,
  thresholdToPct,
  pctToThreshold,
  rmsToDb,
  dbToRms,
} from './audioGate';

describe('audioGate', () => {
  it('meter full-scale equals the max threshold', () => {
    expect(METER_FULL_SCALE).toBe(GATE_THRESHOLD_MAX);
  });

  it('maps the range endpoints to 0% and 100%', () => {
    expect(thresholdToPct(GATE_THRESHOLD_MIN)).toBe(0);
    expect(thresholdToPct(GATE_THRESHOLD_MAX)).toBe(100);
  });

  it('maps the default threshold to 50%', () => {
    expect(thresholdToPct(DEFAULT_VAD_THRESHOLD)).toBe(50);
  });

  it('converts percentages to threshold endpoints and midpoint correctly', () => {
    expect(pctToThreshold(0)).toBe(GATE_THRESHOLD_MIN);
    expect(pctToThreshold(50)).toBe(DEFAULT_VAD_THRESHOLD);
    expect(pctToThreshold(100)).toBe(GATE_THRESHOLD_MAX);
  });

  it('preserves round-trip percentage conversion', () => {
    for (let pct = 0; pct <= 100; pct += 5) {
      expect(thresholdToPct(pctToThreshold(pct))).toBe(pct);
    }
  });

  it('handles zero and negative levels gracefully', () => {
    expect(thresholdToPct(0)).toBe(0);
    expect(thresholdToPct(-1)).toBe(0);
    expect(rmsToDb(0)).toBe(-50);
  });

  it('dbToRms and rmsToDb are inverses within range', () => {
    expect(Math.round(rmsToDb(dbToRms(-30)))).toBe(-30);
  });
});
