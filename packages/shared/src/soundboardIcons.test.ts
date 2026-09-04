import { describe, expect, it } from 'vitest';
import {
  MAX_SOUNDBOARD_ICON_NAME_LEN,
  SOUNDBOARD_ICON_NAMES,
  SOUNDBOARD_ICON_NAME_SET,
} from './soundboardIcons';

/**
 * List integrity. The renderer's `Record<SoundboardIconName, LucideIcon>` map
 * already fails typecheck on a missing or unknown key, so this covers only the
 * drift classes TYPES cannot see — chiefly a duplicate entry, which collapses
 * in the union and would otherwise render twice in the picker silently.
 */
describe('SOUNDBOARD_ICON_NAMES', () => {
  it('has no duplicates', () => {
    expect(new Set(SOUNDBOARD_ICON_NAMES).size).toBe(SOUNDBOARD_ICON_NAMES.length);
  });

  it('is the documented size', () => {
    expect(SOUNDBOARD_ICON_NAMES).toHaveLength(322);
  });

  it('uses lowercase kebab-case ids only', () => {
    // Lucide's canonical ids are kebab-case; a PascalCase export name here
    // would typecheck against the union but never resolve in the picker.
    for (const name of SOUNDBOARD_ICON_NAMES) {
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('fits the sanitizer length bound', () => {
    for (const name of SOUNDBOARD_ICON_NAMES) {
      expect(name.length).toBeLessThanOrEqual(MAX_SOUNDBOARD_ICON_NAME_LEN);
    }
  });

  it('excludes the reserved UI glyphs', () => {
    // `ban` is the picker's "None" cell and `music-2` is the render fallback.
    // Pickable, either would make "no icon" indistinguishable from a choice.
    expect(SOUNDBOARD_ICON_NAME_SET.has('ban')).toBe(false);
    expect(SOUNDBOARD_ICON_NAME_SET.has('music-2')).toBe(false);
  });

  it('exposes every name through the lookup set', () => {
    expect(SOUNDBOARD_ICON_NAME_SET.size).toBe(SOUNDBOARD_ICON_NAMES.length);
    for (const name of SOUNDBOARD_ICON_NAMES) {
      expect(SOUNDBOARD_ICON_NAME_SET.has(name)).toBe(true);
    }
  });
});
