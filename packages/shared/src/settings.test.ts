import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS, SETTING_ARRAY_ENTRIES, defaultSettings, sameShape, type PersistedSettings } from './settings';

describe('SETTING_ARRAY_ENTRIES', () => {
  const sanitized = (Object.keys(SETTING_ARRAY_ENTRIES) as (keyof typeof SETTING_ARRAY_ENTRIES)[]).filter(
    (key) => typeof SETTING_ARRAY_ENTRIES[key] === 'function',
  );

  it('has a sanitizer for every object list', () => {
    expect(sanitized.length).toBeGreaterThan(0);
  });

  it.each(sanitized)('%s drops junk entries at sameShape', (key) => {
    const out = sameShape([null, 1, 'x', {}], defaultSettings()[key as keyof PersistedSettings], key);
    expect(Array.isArray(out)).toBe(true);
    for (const entry of out as unknown[]) {
      expect(entry === null || typeof entry === 'number' || typeof entry === 'string').toBe(false);
    }
  });

  it('keeps a junk slot of a positional list in place', () => {
    expect(sameShape([1, 'x', null], defaultSettings().soundboardMidiNotes, 'soundboardMidiNotes')).toStrictEqual([1, 'x', null]);
  });
});

describe('defaultSettings', () => {
  it('initializes default quickReactions with the curated 24-emoji list', () => {
    const settings = defaultSettings();
    expect(settings.quickReactions).toHaveLength(24);
    expect(settings.quickReactions).toEqual(DEFAULT_QUICK_REACTIONS);
  });

  it('hands out fresh lists and objects, so an edit reaches neither the next caller nor the table', () => {
    const first = defaultSettings();
    first.spaces.push({ id: 's', name: 'S', rooms: [] });
    first.peerVolumes.u1 = 1;
    first.quickReactions.pop();
    const second = defaultSettings();
    expect(second.spaces).toEqual([]);
    expect(second.peerVolumes).toEqual({});
    expect(second.quickReactions).toHaveLength(24);
  });
});
