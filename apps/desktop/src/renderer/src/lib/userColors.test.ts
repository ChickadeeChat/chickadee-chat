import { describe, it, expect } from 'vitest';
import { DEFAULT_UI_ACCENT, UI_ACCENT_COLORS, USER_COLORS, contrastInk, resolveAccentColor, resolveOnAccent, userColor, withAlpha } from './userColors';

describe('withAlpha', () => {
  it('wraps a hex color in a color-mix with the given opacity percent', () => {
    expect(withAlpha('#f59e0b', 44)).toBe('color-mix(in srgb, #f59e0b 44%, transparent)');
  });

  it('works with CSS variable colors', () => {
    expect(withAlpha('var(--accent)', 5)).toBe('color-mix(in srgb, var(--accent) 5%, transparent)');
  });
});

describe('userColor', () => {
  it('is deterministic for a given seed', () => {
    expect(userColor('user-abc')).toBe(userColor('user-abc'));
  });

  it('always returns a palette entry', () => {
    for (const seed of ['user-abc', 'user-xyz', '', 'a', 'f3a9c2e1-7b44-4d0e-9a51-0c8e2b6d1f37']) {
      expect(USER_COLORS).toContain(userColor(seed));
    }
  });

  it('keeps the auto colors it gave before red and yellow joined the palette', () => {
    expect(userColor('user-abc')).toBe('#8a63e8');
    expect(userColor('user-xyz')).toBe('#3fa65c');
    expect(userColor('f3a9c2e1-7b44-4d0e-9a51-0c8e2b6d1f37')).toBe('#8fb02a');
  });
});

describe('UI_ACCENT_COLORS', () => {
  it('leads with the brand orange and offers no second orange and no red', () => {
    expect(UI_ACCENT_COLORS[0]).toBe(DEFAULT_UI_ACCENT);
    expect(UI_ACCENT_COLORS).not.toContain('#ff6700');
    expect(UI_ACCENT_COLORS).not.toContain('#e94f55');
    expect(USER_COLORS).toContain('#ff6700');
    expect(USER_COLORS).toContain('#e94f55');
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

  it('agrees with itself regardless of who is asking: same userId, same color', () => {
    // This is the property that keeps "what color is user X" in sync across every
    // client without any network round-trip: it's a pure function of their userId.
    const seenBySelf = resolveAccentColor('', 'user-abc');
    const seenByAPeer = resolveAccentColor('', 'user-abc');
    expect(seenBySelf).toBe(seenByAPeer);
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
