import { describe, expect, it } from 'vitest';
import { SOUNDBOARD_ICON_NAMES } from '@chickadee/shared';
import { SOUNDBOARD_FALLBACK_ICON, SOUNDBOARD_ICONS, resolveSoundboardIcon } from './soundboardIcons';

describe('SOUNDBOARD_ICONS', () => {
  it('maps every allowlisted name to a component', () => {
    // The Record<> annotation already enforces this at typecheck time; asserting
    // it at runtime catches an entry that typechecks but resolves to undefined
    // (e.g. a lucide export removed by a version bump).
    expect(Object.keys(SOUNDBOARD_ICONS)).toHaveLength(SOUNDBOARD_ICON_NAMES.length);
    for (const name of SOUNDBOARD_ICON_NAMES) {
      expect(SOUNDBOARD_ICONS[name]).toBeDefined();
    }
  });

  it('has no keys outside the allowlist', () => {
    const allowed = new Set<string>(SOUNDBOARD_ICON_NAMES);
    for (const key of Object.keys(SOUNDBOARD_ICONS)) {
      expect(allowed.has(key)).toBe(true);
    }
  });
});

describe('resolveSoundboardIcon', () => {
  it('returns the mapped component for an allowlisted name', () => {
    expect(resolveSoundboardIcon('bell')).toBe(SOUNDBOARD_ICONS.bell);
  });

  it('falls back for a clip with no icon', () => {
    expect(resolveSoundboardIcon(undefined)).toBe(SOUNDBOARD_FALLBACK_ICON);
    expect(resolveSoundboardIcon('')).toBe(SOUNDBOARD_FALLBACK_ICON);
  });

  it('falls back for an unknown name rather than returning undefined', () => {
    // Load-bearing: useSignaling writes a peer's advertised clips into `peers`
    // verbatim, so a newer peer naming an icon this build lacks would otherwise
    // hand React `undefined` — "Element type is invalid", crashing the whole
    // popover instead of degrading one tile.
    expect(resolveSoundboardIcon('nope-not-real')).toBe(SOUNDBOARD_FALLBACK_ICON);
    expect(resolveSoundboardIcon('constructor')).toBe(SOUNDBOARD_FALLBACK_ICON);
    expect(resolveSoundboardIcon('toString')).toBe(SOUNDBOARD_FALLBACK_ICON);
  });
});
