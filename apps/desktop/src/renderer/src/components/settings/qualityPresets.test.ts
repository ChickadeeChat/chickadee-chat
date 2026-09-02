import { describe, expect, it } from 'vitest';
import {
  CUSTOM_PRESET_ID,
  QUALITY_PRESETS,
  presetById,
  presetIdFor,
} from './qualityPresets';
import { defaultSettings } from '@chickadee/shared';

describe('presetIdFor', () => {
  it('maps each preset pair back to its own id', () => {
    for (const p of QUALITY_PRESETS) {
      expect(presetIdFor(p.videoQuality, p.uploadBudgetMbps)).toBe(p.id);
    }
  });

  it('reads an off-table pair as Custom', () => {
    expect(presetIdFor('high', 50)).toBe(CUSTOM_PRESET_ID);
    expect(presetIdFor('max', 0)).toBe(CUSTOM_PRESET_ID);
    expect(presetIdFor('saver', 30)).toBe(CUSTOM_PRESET_ID);
  });

  it('needs BOTH halves to match — a right tier with a wrong budget is Custom', () => {
    const high = presetById('high')!;
    expect(presetIdFor(high.videoQuality, high.uploadBudgetMbps + 1)).toBe(CUSTOM_PRESET_ID);
  });
});

describe('the preset table', () => {
  it('has unique ids and unique pairs', () => {
    const ids = QUALITY_PRESETS.map((p) => p.id);
    const pairs = QUALITY_PRESETS.map((p) => `${p.videoQuality}:${p.uploadBudgetMbps}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('runs best-first, like the other tier lists', () => {
    const budgets = QUALITY_PRESETS.map((p) => p.uploadBudgetMbps);
    expect(budgets).toEqual([...budgets].sort((a, b) => b - a));
  });

  it('every label states the budget it actually sets', () => {
    for (const p of QUALITY_PRESETS) {
      expect(p.label).toContain(`${p.uploadBudgetMbps} Mbps`);
    }
  });

  it("the shipped defaults land on a preset, not on Custom", () => {
    const d = defaultSettings();
    expect(presetIdFor(d.videoQuality, d.uploadBudgetMbps)).not.toBe(CUSTOM_PRESET_ID);
  });

  it('exactly one preset is marked recommended, and it is the default pair', () => {
    const recommended = QUALITY_PRESETS.filter((p) => p.label.includes('(recommended)'));
    expect(recommended).toHaveLength(1);
    const d = defaultSettings();
    expect(recommended[0].videoQuality).toBe(d.videoQuality);
    expect(recommended[0].uploadBudgetMbps).toBe(d.uploadBudgetMbps);
  });
});

describe('presetById', () => {
  it('round-trips every table entry', () => {
    for (const p of QUALITY_PRESETS) expect(presetById(p.id)).toEqual(p);
  });

  it('is undefined for Custom and for nonsense', () => {
    expect(presetById(CUSTOM_PRESET_ID)).toBeUndefined();
    expect(presetById('nope')).toBeUndefined();
  });
});
