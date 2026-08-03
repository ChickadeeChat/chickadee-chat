import { describe, expect, it } from 'vitest';
import { RECENT_CLIPS_CAP, clipRef, parseClipRef, updateRecentRefs } from './soundboardRefs';

const hash = 'a'.repeat(64);

describe('clipRef / parseClipRef', () => {
  it('round-trips both sources', () => {
    expect(parseClipRef(clipRef('preset', 'air-horn'))).toEqual({ source: 'preset', id: 'air-horn' });
    expect(parseClipRef(clipRef('custom', hash))).toEqual({ source: 'custom', id: hash });
  });

  // Splitting on every colon would truncate the id instead of rejecting it —
  // the worse failure for a value read back off disk.
  it('splits on the FIRST colon only, keeping an id with colons intact', () => {
    expect(parseClipRef('custom:ab:cd:ef')).toEqual({ source: 'custom', id: 'ab:cd:ef' });
  });

  it('rejects anything that is not a well-formed ref', () => {
    expect(parseClipRef('')).toBeNull();
    expect(parseClipRef('air-horn')).toBeNull(); // no separator
    expect(parseClipRef('peer:abc')).toBeNull(); // unknown source
    expect(parseClipRef(':abc')).toBeNull(); // empty source
    expect(parseClipRef('custom:')).toBeNull(); // empty id
  });

  it('rejects non-string input (a corrupt persisted value)', () => {
    expect(parseClipRef(null)).toBeNull();
    expect(parseClipRef(undefined)).toBeNull();
    expect(parseClipRef(42)).toBeNull();
    expect(parseClipRef({ source: 'custom', id: hash })).toBeNull();
  });
});

describe('updateRecentRefs', () => {
  it('puts a new ref at the front', () => {
    expect(updateRecentRefs(['b', 'c'], 'a')).toEqual(['a', 'b', 'c']);
  });

  it('MOVES an existing ref to the front rather than duplicating it', () => {
    expect(updateRecentRefs(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
  });

  it('trims to the cap, dropping the oldest', () => {
    expect(updateRecentRefs(['b', 'c', 'd'], 'a', 3)).toEqual(['a', 'b', 'c']);
  });

  it('never mutates its input', () => {
    const before = ['a', 'b'];
    const copy = [...before];
    updateRecentRefs(before, 'c');
    expect(before).toEqual(copy);
  });

  it('yields an empty list for a zero cap', () => {
    expect(updateRecentRefs(['a', 'b'], 'c', 0)).toEqual([]);
  });

  it('defaults to RECENT_CLIPS_CAP', () => {
    const many = Array.from({ length: 20 }, (_, i) => `custom:${i}`);
    expect(updateRecentRefs(many, 'custom:new')).toHaveLength(RECENT_CLIPS_CAP);
  });
});
