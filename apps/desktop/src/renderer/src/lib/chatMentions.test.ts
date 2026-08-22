import { describe, expect, it } from 'vitest';
import { applyMention, findMentionQuery, rankMentionCandidates } from './chatMentions';

describe('findMentionQuery', () => {
  it('finds a mention at the start of the draft', () => {
    expect(findMentionQuery('@al', 3)).toEqual({ start: 0, query: 'al' });
  });

  it('finds a mention after whitespace', () => {
    expect(findMentionQuery('hey @bo', 7)).toEqual({ start: 4, query: 'bo' });
  });

  it('opens on a bare @ so typing one lists everyone', () => {
    expect(findMentionQuery('hey @', 5)).toEqual({ start: 4, query: '' });
  });

  it('ignores a mid-word @ (email addresses etc.)', () => {
    expect(findMentionQuery('mail me at a@b', 14)).toBeNull();
  });

  it('closes once the query would span whitespace', () => {
    expect(findMentionQuery('@al ready', 9)).toBeNull();
  });

  it('closes on a second @', () => {
    expect(findMentionQuery('@a@b', 4)).toBeNull();
  });

  it('respects the caret rather than the whole string', () => {
    // Caret sits right after "@al"; the rest of the line must not be consumed.
    expect(findMentionQuery('@alice is here', 3)).toEqual({ start: 0, query: 'al' });
  });

  it('returns null with no @ at all, and clamps an out-of-range caret', () => {
    expect(findMentionQuery('nothing here', 12)).toBeNull();
    expect(findMentionQuery('@al', 999)).toEqual({ start: 0, query: 'al' });
    expect(findMentionQuery('@al', -5)).toBeNull();
  });

  it('gives up on an absurdly long query', () => {
    expect(findMentionQuery(`@${'a'.repeat(40)}`, 41)).toBeNull();
  });
});

describe('rankMentionCandidates', () => {
  const names = ['Alice', 'Albert', 'Bob', 'Calvin', 'malice'];

  it('puts prefix matches before substring matches', () => {
    // Calvin and malice both merely CONTAIN "al", so they sort after the two
    // that start with it, keeping their original relative order.
    expect(rankMentionCandidates(names, 'al')).toEqual(['Alice', 'Albert', 'Calvin', 'malice']);
  });

  it('is case-insensitive and order-stable within a bucket', () => {
    expect(rankMentionCandidates(names, 'AL')).toEqual(['Alice', 'Albert', 'Calvin', 'malice']);
  });

  it('lists everyone for an empty query', () => {
    expect(rankMentionCandidates(names, '')).toEqual(names);
  });

  it('returns nothing when nothing matches', () => {
    expect(rankMentionCandidates(names, 'zzz')).toEqual([]);
  });

  it('honors the limit', () => {
    expect(rankMentionCandidates(names, '', 2)).toEqual(['Alice', 'Albert']);
  });
});

describe('applyMention', () => {
  it('replaces the query and leaves the caret after a trailing space', () => {
    expect(applyMention('hey @al', 4, 7, 'Alice')).toEqual({ text: 'hey @Alice ', caret: 11 });
  });

  it('keeps text after the caret intact', () => {
    expect(applyMention('hey @al there', 4, 7, 'Alice')).toEqual({
      text: 'hey @Alice  there',
      caret: 11,
    });
  });

  it('handles a name containing a space', () => {
    const out = applyMention('@ma', 0, 3, 'Mary Jane');
    expect(out.text).toBe('@Mary Jane ');
    expect(out.caret).toBe(11);
  });

  it('round-trips with findMentionQuery', () => {
    const draft = 'ping @al';
    const q = findMentionQuery(draft, draft.length)!;
    expect(applyMention(draft, q.start, draft.length, 'Alice').text).toBe('ping @Alice ');
  });
});
