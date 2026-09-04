import { describe, expect, it } from 'vitest';
import { SOUNDBOARD_ICON_NAMES } from '@chickadee/shared';
import { SOUNDBOARD_ICON_ALIASES, iconMatchesQuery } from './soundboardIconSearch';

describe('SOUNDBOARD_ICON_ALIASES', () => {
  it('keys only allowlisted names', () => {
    // The Partial<Record<>> annotation enforces this at typecheck time; this
    // catches a key that typechecks against a since-renamed union member.
    const allowed = new Set<string>(SOUNDBOARD_ICON_NAMES);
    for (const key of Object.keys(SOUNDBOARD_ICON_ALIASES)) {
      expect(allowed.has(key)).toBe(true);
    }
  });

  it('holds lowercase space-separated words only', () => {
    // The picker lowercases and trims the query once, so an uppercase letter or
    // a stray comma here is a word that can never be matched.
    for (const words of Object.values(SOUNDBOARD_ICON_ALIASES)) {
      expect(words).toMatch(/^[a-z0-9]+( [a-z0-9]+)*$/);
    }
  });

  it('carries no word the id already contains', () => {
    // Such a word costs a second `includes` and finds nothing new.
    const redundant: string[] = [];
    for (const [name, words] of Object.entries(SOUNDBOARD_ICON_ALIASES)) {
      for (const word of words.split(' ')) if (name.includes(word)) redundant.push(`${name}: ${word}`);
    }
    expect(redundant).toEqual([]);
  });
});

describe('iconMatchesQuery', () => {
  it('matches on the id', () => {
    expect(iconMatchesQuery('megaphone', 'phone')).toBe(true);
  });

  it('matches on an alias word', () => {
    expect(iconMatchesQuery('megaphone', 'horn')).toBe(true);
    expect(iconMatchesQuery('drum', 'badum')).toBe(true);
    expect(iconMatchesQuery('toilet', 'flush')).toBe(true);
  });

  it('rejects a name with no alias entry and no substring hit', () => {
    expect(iconMatchesQuery('apple', 'flush')).toBe(false);
  });
});
