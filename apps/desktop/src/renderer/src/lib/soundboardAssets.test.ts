import { describe, expect, it } from 'vitest';
import { PRESET_CLIPS, getPresetUrl, prettifyName } from './soundboardAssets';

describe('prettifyName', () => {
  it('title-cases kebab- and snake_case ids', () => {
    expect(prettifyName('air-horn')).toBe('Air Horn');
    expect(prettifyName('sad_trombone')).toBe('Sad Trombone');
  });

  it('handles a single word', () => {
    expect(prettifyName('beep')).toBe('Beep');
  });

  it('falls back to a generic name for an empty/symbol-only id', () => {
    expect(prettifyName('')).toBe('Sound');
    expect(prettifyName('---')).toBe('Sound');
  });
});

describe('PRESET_CLIPS (bundled assets/soundboard-presets/*.mp3 via import.meta.glob)', () => {
  it('discovers exactly the bundled presets, with resolved URLs, sorted by name', () => {
    // Exact set, not arrayContaining: presets change rarely and by hand, so
    // pinning them catches an asset accidentally deleted or renamed (which
    // would otherwise just silently vanish from the popover).
    expect([...PRESET_CLIPS.map((c) => c.id)].sort()).toEqual([
      'air-horn',
      'aww',
      'correct',
      'countdown',
      'elevator',
      'golf-clap',
      'incorrect',
      'rimshot',
      'sad-violin',
      'trombone',
    ]);
    for (const clip of PRESET_CLIPS) {
      expect(typeof clip.url).toBe('string');
      expect(clip.url.length).toBeGreaterThan(0);
    }
    const names = PRESET_CLIPS.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('gives every preset an icon', () => {
    // The runtime deliberately degrades an unmapped preset to the fallback
    // glyph rather than breaking, so nothing else would ever surface a missed
    // PRESET_ICONS entry — it would just sit there as the odd generic tile in
    // an otherwise iconed grid. This is the only thing that catches it.
    for (const clip of PRESET_CLIPS) {
      expect(clip.icon, `preset "${clip.id}" has no PRESET_ICONS entry`).toBeDefined();
    }
  });

  it('getPresetUrl resolves a known id and returns undefined for an unknown one', () => {
    expect(getPresetUrl('air-horn')).toBe(PRESET_CLIPS.find((c) => c.id === 'air-horn')?.url);
    expect(getPresetUrl('does-not-exist')).toBeUndefined();
  });
});
