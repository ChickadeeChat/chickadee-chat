import { describe, expect, it } from 'vitest';
import {
  PRONUNCIATIONS_MAX,
  PRONUNCIATION_GROUP_NAME_MAX,
  PRONUNCIATION_GROUPS_MAX,
  sanitizePronunciations,
} from './pronunciationSanitize';

describe('sanitizePronunciations', () => {
  it('keeps good entries, trimming the respelling', () => {
    expect(sanitizePronunciations([{ word: "Xy_rex's9", sayAs: "  zy rex-o's " }])).toEqual([{ word: "Xy_rex's9", sayAs: "zy rex-o's" }]);
  });

  it('returns [] for non-arrays and drops bad shapes', () => {
    expect(sanitizePronunciations(undefined)).toEqual([]);
    expect(sanitizePronunciations({ word: 'a', sayAs: 'b' })).toEqual([]);
    expect(sanitizePronunciations([null, 7, 'x', {}, { word: 'a' }, { word: 1, sayAs: 'b' }, { word: 'a', sayAs: 2 }])).toEqual([]);
  });

  it('enforces the word charset and both length limits', () => {
    expect(sanitizePronunciations([{ word: 'a b', sayAs: 'x' }, { word: 'a-b', sayAs: 'x' }, { word: '', sayAs: 'x' }, { word: 'é', sayAs: 'x' }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a'.repeat(41), sayAs: 'x' }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a'.repeat(40), sayAs: 'x' }])).toHaveLength(1);
    expect(sanitizePronunciations([{ word: 'a', sayAs: 'x'.repeat(81) }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a', sayAs: 'x'.repeat(80) }])).toHaveLength(1);
  });

  it('refuses an empty or non-letter respelling', () => {
    expect(sanitizePronunciations([{ word: 'a', sayAs: '   ' }, { word: 'b', sayAs: 'x1' }, { word: 'c', sayAs: 'x.y' }])).toEqual([]);
  });

  it('de-duplicates by lowercased word (first wins) and caps the list', () => {
    expect(sanitizePronunciations([{ word: 'Ada', sayAs: 'ay da' }, { word: 'ADA', sayAs: 'ah da' }])).toEqual([{ word: 'Ada', sayAs: 'ay da' }]);
    const flood = Array.from({ length: PRONUNCIATIONS_MAX + 20 }, (_, i) => ({ word: `w${i}`, sayAs: 'x' }));
    expect(sanitizePronunciations(flood)).toHaveLength(PRONUNCIATIONS_MAX);
  });

  it('passes an old flat list through unchanged', () => {
    const flat = [{ word: 'a', sayAs: 'x' }, { word: 'b', sayAs: 'y' }];
    expect(sanitizePronunciations(flat)).toEqual(flat);
  });

  it('keeps headings trimmed and clamped, dropping empty and case-duplicate ones', () => {
    const long = 'g'.repeat(PRONUNCIATION_GROUP_NAME_MAX + 5);
    expect(sanitizePronunciations([{ group: '  Names ' }, { group: '   ' }, { group: 'NAMES' }, { group: 7 }, { group: long }, { word: 'a', sayAs: 'x' }])).toEqual([
      { group: 'Names' },
      { group: 'g'.repeat(PRONUNCIATION_GROUP_NAME_MAX) },
      { word: 'a', sayAs: 'x' },
    ]);
  });

  it('keeps collapsed only when it is true', () => {
    expect(sanitizePronunciations([{ group: 'A', collapsed: true }, { group: 'B', collapsed: 'yes' }, { group: 'C', collapsed: false }, { group: 'D', collapsed: 1 }])).toEqual([
      { group: 'A', collapsed: true },
      { group: 'B' },
      { group: 'C' },
      { group: 'D' },
    ]);
  });

  it('caps headings and counts only words toward the word cap', () => {
    const groups = Array.from({ length: PRONUNCIATION_GROUPS_MAX + 5 }, (_, i) => ({ group: `g${i}` }));
    expect(sanitizePronunciations(groups)).toHaveLength(PRONUNCIATION_GROUPS_MAX);
    const mixed = [
      ...Array.from({ length: PRONUNCIATIONS_MAX }, (_, i) => ({ word: `w${i}`, sayAs: 'x' })),
      { group: 'late' },
      { word: 'extra', sayAs: 'x' },
    ];
    const out = sanitizePronunciations(mixed);
    expect(out).toHaveLength(PRONUNCIATIONS_MAX + 1);
    expect(out[PRONUNCIATIONS_MAX]).toEqual({ group: 'late' });
  });
});
