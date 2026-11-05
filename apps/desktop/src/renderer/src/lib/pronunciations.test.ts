import { describe, expect, it } from 'vitest';
import { applyPronunciations } from './pronunciations';

const list = [{ word: 'Xyrex', sayAs: 'zy rex' }];

describe('applyPronunciations', () => {
  it('returns the text unchanged for an empty list', () => {
    expect(applyPronunciations('hi Xyrex', [])).toBe('hi Xyrex');
  });

  it('ignores headings and leaves text alone for a headings-only list', () => {
    expect(applyPronunciations('hi Xyrex', [{ group: 'Names' }, ...list, { group: 'Empty' }])).toBe('hi zy rex');
    expect(applyPronunciations('hi Xyrex', [{ group: 'Names' }])).toBe('hi Xyrex');
  });

  it('matches whole words case-insensitively', () => {
    expect(applyPronunciations('Xyrex and XYREX and xyrex', list)).toBe('zy rex and zy rex and zy rex');
  });

  it('keeps a possessive or plural ending', () => {
    expect(applyPronunciations("Xyrex's mic, two Xyrexes, many Xyrexs", list)).toBe("zy rex's mic, two zy rexes, many zy rexs");
  });

  it('never matches inside another word', () => {
    expect(applyPronunciations('Xyrexy superXyrex Xyrex9 _Xyrex', list)).toBe('Xyrexy superXyrex Xyrex9 _Xyrex');
  });

  it('matches next to punctuation', () => {
    expect(applyPronunciations('(Xyrex), Xyrex! "Xyrex"? Xyrex.', list)).toBe('(zy rex), zy rex! "zy rex"? zy rex.');
  });

  it('escapes regex-special characters in a word', () => {
    expect(applyPronunciations("it's a_b", [{ word: "it's", sayAs: 'its' }, { word: 'a_b', sayAs: 'ay bee' }])).toBe('its ay bee');
    expect(applyPronunciations('x', [{ word: 'a|b', sayAs: 'q' }])).toBe('x');
  });

  it('prefers the longest word and rebuilds when the list changes', () => {
    const entries = [{ word: "Xyrex's", sayAs: 'one' }, { word: 'Xy', sayAs: 'two' }];
    expect(applyPronunciations("Xyrex's Xy", entries)).toBe('one two');
    expect(applyPronunciations('Xy', [{ word: 'Xy', sayAs: 'three' }])).toBe('three');
  });
});
