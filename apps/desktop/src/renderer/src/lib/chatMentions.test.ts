import { describe, expect, it } from 'vitest';
import { CHAT_MAX_LEN } from '@chickadee/shared';
import { applyMention, findMentionQuery, insertIntoDraft, rankByName, rankMentionCandidates } from './chatMentions';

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

  it('puts an exact name first even when listed later', () => {
    expect(rankMentionCandidates(['Bramwell', 'Bram'], 'bram')).toEqual(['Bram', 'Bramwell']);
  });

  it('ranks a later word start between prefix and contains', () => {
    expect(rankMentionCandidates(['Slovenly', 'Ada Lovelace', 'Love'], 'love')).toEqual(['Love', 'Ada Lovelace', 'Slovenly']);
  });

  it('has no cap', () => {
    const many = Array.from({ length: 20 }, (_, i) => `n${i}`);
    expect(rankMentionCandidates(many, '')).toEqual(many);
    expect(rankMentionCandidates(many, 'n')).toHaveLength(20);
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

describe('insertIntoDraft', () => {
  const full = (n: number): string => 'a'.repeat(n);

  it('splices over the selection and lands the caret after the insert', () => {
    expect(insertIntoDraft('hello world', 6, 11, 'there')).toEqual({ text: 'hello there', caret: 11 });
  });

  it('never grows the draft past the limit, cutting the insert', () => {
    const next = insertIntoDraft(full(CHAT_MAX_LEN - 3), CHAT_MAX_LEN - 3, CHAT_MAX_LEN - 3, 'abcdef');
    expect(next.text).toHaveLength(CHAT_MAX_LEN);
    expect(next.caret).toBe(CHAT_MAX_LEN);
  });

  it('drops an emoji that only half fits rather than splitting its surrogate pair', () => {
    const next = insertIntoDraft(full(CHAT_MAX_LEN - 1), CHAT_MAX_LEN - 1, CHAT_MAX_LEN - 1, '😀');
    expect(next).toEqual({ text: full(CHAT_MAX_LEN - 1), caret: CHAT_MAX_LEN - 1 });
  });

  it('counts the replaced selection as room', () => {
    const next = insertIntoDraft(full(CHAT_MAX_LEN), 0, 2, '😀');
    expect(next.text).toBe('😀' + full(CHAT_MAX_LEN - 2));
  });

  it('keeps a mention within the limit too', () => {
    expect(applyMention(full(CHAT_MAX_LEN - 4) + '@al', CHAT_MAX_LEN - 4, CHAT_MAX_LEN - 1, 'Alice').text).toHaveLength(CHAT_MAX_LEN);
  });
});

describe('rankByName', () => {
  const items = [{ n: 'Slovenly' }, { n: 'Ada Lovelace' }, { n: 'Love' }];

  it('ranks objects by their name like names', () => {
    expect(rankByName(items, 'love', (i) => i.n).map((i) => i.n)).toEqual(['Love', 'Ada Lovelace', 'Slovenly']);
  });

  it('returns a copy of everything for an empty query', () => {
    const all = rankByName(items, '', (i) => i.n);
    expect(all).toEqual(items);
    expect(all).not.toBe(items);
  });
});
