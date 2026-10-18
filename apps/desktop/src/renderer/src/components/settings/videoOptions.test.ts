// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_PRESET_ID,
  QUALITY_PRESETS,
  applyPreset,
  framerateOptions,
  presetById,
  presetIdFor,
  resolutionOptions,
} from './videoOptions';
import { defaultSettings } from '@chickadee/shared';
import { readSetting, writeSettings } from '../../lib/settings';

describe('the option lists both video surfaces offer', () => {
  it('lists every capture resolution highest first, the screen stopping at 720p', () => {
    expect(resolutionOptions('camera').map((o) => o.value)).toEqual(['4K', '1440p', '1080p', '720p', '480p']);
    expect(resolutionOptions('screen').map((o) => o.value)).toEqual(['4K', '1440p', '1080p', '720p']);
  });

  it("recommends 30 fps for the screen alone", () => {
    expect(framerateOptions('screen').map((o) => o.label)).toEqual(['60 fps', '30 fps (recommended)', '15 fps']);
    expect(framerateOptions('camera').map((o) => o.label)).toEqual(['60 fps', '30 fps', '15 fps']);
  });
});

describe('applyPreset', () => {
  it('writes both halves of a preset, and nothing for Custom', () => {
    applyPreset('low');
    expect([readSetting('videoQuality'), readSetting('uploadBudgetMbps')]).toEqual(['saver', 10]);

    writeSettings({ videoQuality: 'high', uploadBudgetMbps: 50 });
    applyPreset(CUSTOM_PRESET_ID);
    expect([readSetting('videoQuality'), readSetting('uploadBudgetMbps')]).toEqual(['high', 50]);
  });
});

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

  it('needs BOTH halves to match: a right tier with a wrong budget is Custom', () => {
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

  it('the shipped defaults land on the medium preset', () => {
    const d = defaultSettings();
    expect(presetIdFor(d.videoQuality, d.uploadBudgetMbps)).toBe('medium');
  });

  it('no presets are marked with (recommended): upload choice is connection-dependent', () => {
    const recommended = QUALITY_PRESETS.filter((p) => p.label.includes('(recommended)'));
    expect(recommended).toHaveLength(0);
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
