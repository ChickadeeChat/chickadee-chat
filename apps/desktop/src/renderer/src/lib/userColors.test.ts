import { describe, it, expect } from 'vitest';
import { MAX_CUSTOM_COLORS, USER_COLORS, contrastInk, hslToHex, randomAccentColor, rememberColor, rememberRandomColor, replaceCustomColor, resolveAccentColor, resolveOnAccent, userColor, withAlpha } from './userColors';

describe('withAlpha', () => {
  it('wraps a hex color in a color-mix with the given opacity percent', () => {
    expect(withAlpha('#f59e0b', 44)).toBe('color-mix(in srgb, #f59e0b 44%, transparent)');
  });

  it('works with CSS variable colors', () => {
    expect(withAlpha('var(--accent)', 5)).toBe('color-mix(in srgb, var(--accent) 5%, transparent)');
  });
});

describe('hslToHex', () => {
  it('converts known primary hues at full saturation', () => {
    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(hslToHex(120, 100, 50)).toBe('#00ff00');
    expect(hslToHex(240, 100, 50)).toBe('#0000ff');
  });

  it('converts achromatic lightness extremes regardless of hue/saturation', () => {
    expect(hslToHex(0, 0, 0)).toBe('#000000');
    expect(hslToHex(0, 0, 100)).toBe('#ffffff');
  });

  it('wraps out-of-range hues the same as their in-range equivalent', () => {
    expect(hslToHex(360, 100, 50)).toBe(hslToHex(0, 100, 50));
    expect(hslToHex(-10, 100, 50)).toBe(hslToHex(350, 100, 50));
  });
});

describe('userColor', () => {
  it('is deterministic for a given seed', () => {
    expect(userColor('user-abc')).toBe(userColor('user-abc'));
  });

  it('returns a valid hex color', () => {
    expect(userColor('user-abc')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('differs for different seeds (not a constant)', () => {
    expect(userColor('user-abc')).not.toBe(userColor('user-xyz'));
  });
});

describe('resolveAccentColor', () => {
  it('prefers an explicit accent color over the auto color', () => {
    expect(resolveAccentColor('#123456', 'user-abc')).toBe('#123456');
  });

  it('falls back to the deterministic auto color when unset', () => {
    expect(resolveAccentColor('', 'user-abc')).toBe(userColor('user-abc'));
    expect(resolveAccentColor(null, 'user-abc')).toBe(userColor('user-abc'));
    expect(resolveAccentColor(undefined, 'user-abc')).toBe(userColor('user-abc'));
  });

  it('rejects a malformed accent from the wire, falling back to the auto color', () => {
    // A Space can point at any signaling URL, so server-side sanitizing is not
    // an invariant the renderer can rely on. Anything that isn't #rrggbb is
    // treated as unset rather than passed through into a CSS custom property.
    for (const bad of ['red', 'rgb(1,2,3)', '#12345', '#1234567', 'var(--x)', '#12345g', 'blue; background:url(http://evil)']) {
      expect(resolveAccentColor(bad, 'user-abc')).toBe(userColor('user-abc'));
    }
  });

  it('normalizes a valid accent to lowercase', () => {
    expect(resolveAccentColor('#ABCDEF', 'user-abc')).toBe('#abcdef');
  });

  it('agrees with itself regardless of who is asking — same userId, same color', () => {
    // This is the property that keeps "what color is user X" in sync across every
    // client without any network round-trip: it's a pure function of their userId.
    const seenBySelf = resolveAccentColor('', 'user-abc');
    const seenByAPeer = resolveAccentColor('', 'user-abc');
    expect(seenBySelf).toBe(seenByAPeer);
  });
});

describe('randomAccentColor', () => {
  it('returns a valid hex color', () => {
    expect(randomAccentColor()).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('contrastInk', () => {
  it('picks near-black ink for a light fill', () => {
    expect(contrastInk('#ffffff')).toBe('var(--on-accent)');
  });

  it('picks near-white ink for a dark fill', () => {
    expect(contrastInk('#000000')).toBe('var(--on-media)');
  });

  it('picks near-black ink for blaze orange (the documented 2.9:1-vs-6.7:1 case)', () => {
    // Matches the ratios already called out in docs/agents/ui.md: white-on-#FF6700 is 2.9:1
    // (too low), near-black wins by a wide margin.
    expect(contrastInk('#ff6700')).toBe('var(--on-accent)');
  });
});

describe('resolveOnAccent', () => {
  it('returns #070d0d for light fills and blaze orange', () => {
    expect(resolveOnAccent('#ffffff')).toBe('#070d0d');
    expect(resolveOnAccent('#ff6700')).toBe('#070d0d');
  });

  it('returns #ffffff for dark fills', () => {
    expect(resolveOnAccent('#000000')).toBe('#ffffff');
    expect(resolveOnAccent('#121826')).toBe('#ffffff');
  });
});

describe('rememberColor', () => {
  it('appends a finished pick, newest last', () => {
    expect(rememberColor(['#111111'], '#222222')).toEqual(['#111111', '#222222']);
  });

  it('leaves an already-remembered color where it is — the row is read by position', () => {
    expect(rememberColor(['#111111', '#222222'], '#111111')).toEqual(['#111111', '#222222']);
  });

  it('does not remember a color the preset row already offers', () => {
    expect(rememberColor([], USER_COLORS[3])).toEqual([]);
    expect(rememberColor([], USER_COLORS[3].toUpperCase())).toEqual([]);
  });

  it('evicts nothing at the cap — the add slot is hidden instead', () => {
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, i) => `#0000${i}${i}`);
    expect(rememberColor(full, '#abcdef')).toEqual(full);
  });
});

describe('rememberRandomColor', () => {
  it('appends a rolled color when below cap', () => {
    expect(rememberRandomColor(['#111111'], '#222222')).toEqual(['#111111', '#222222']);
  });

  it('cycles the 8th slot in place when at cap', () => {
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, i) => `#0000${i}${i}`);
    const cycled = rememberRandomColor(full, '#abcdef');
    expect(cycled.length).toBe(MAX_CUSTOM_COLORS);
    expect(cycled[MAX_CUSTOM_COLORS - 1]).toBe('#abcdef');
    expect(cycled.slice(0, MAX_CUSTOM_COLORS - 1)).toEqual(full.slice(0, MAX_CUSTOM_COLORS - 1));
  });
});

describe('replaceCustomColor', () => {
  it('replaces a color at the specified index in-place', () => {
    expect(replaceCustomColor(['#111111', '#222222', '#333333'], 1, '#444444')).toEqual(['#111111', '#444444', '#333333']);
  });

  it('leaves the list untouched when index is out of bounds', () => {
    expect(replaceCustomColor(['#111111'], -1, '#222222')).toEqual(['#111111']);
    expect(replaceCustomColor(['#111111'], 1, '#222222')).toEqual(['#111111']);
  });
});
