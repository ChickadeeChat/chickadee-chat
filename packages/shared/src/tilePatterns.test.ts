import { describe, expect, it } from 'vitest';
import { sanitizeTilePattern, TILE_PATTERNS } from './tilePatterns';

describe('tilePatterns', () => {
  it('offers none first, so the default reads as an opt-out', () => {
    expect(TILE_PATTERNS[0].id).toBe('none');
  });

  // Each id is also a `[data-tile-pattern='<id>']` selector in styles.css.
  it('keeps ids unique and selector-safe', () => {
    const ids = TILE_PATTERNS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+$/);
  });

  it('accepts every advertised id', () => {
    for (const { id } of TILE_PATTERNS) expect(sanitizeTilePattern(id)).toBe(id);
  });

  it('collapses unknown, malformed, and non-string values to none', () => {
    expect(sanitizeTilePattern('unknown')).toBe('none');
    expect(sanitizeTilePattern('topography')).toBe('none');
    expect(sanitizeTilePattern('')).toBe('none');
    expect(sanitizeTilePattern(null)).toBe('none');
    expect(sanitizeTilePattern(undefined)).toBe('none');
    expect(sanitizeTilePattern(123)).toBe('none');
    // A prototype key must not resolve through the Set-backed lookup.
    expect(sanitizeTilePattern('constructor')).toBe('none');
  });

  it('normalizes case and surrounding whitespace', () => {
    expect(sanitizeTilePattern('TICTACTOE')).toBe('tictactoe');
    expect(sanitizeTilePattern('  leaves  ')).toBe('leaves');
  });
});
