import { describe, expect, it } from 'vitest';
import { CHAT_MAX_LEN } from '@chickadee/shared';
import { findTriggerQuery, insertIntoDraft, mentionPicker, rankByName } from './chatMentions';

describe('findTriggerQuery', () => {
  it('finds a mention at the start of the draft', () => {
    expect(findTriggerQuery('@al', 3)).toEqual({ start: 0, query: 'al' });
  });

  it('finds a mention after whitespace', () => {
    expect(findTriggerQuery('hey @bo', 7)).toEqual({ start: 4, query: 'bo' });
  });

  it('opens on a bare @ so typing one lists everyone', () => {
    expect(findTriggerQuery('hey @', 5)).toEqual({ start: 4, query: '' });
  });

  it('ignores a mid-word @ (email addresses etc.)', () => {
    expect(findTriggerQuery('mail me at a@b', 14)).toBeNull();
  });

  it('closes once the query would span whitespace', () => {
    expect(findTriggerQuery('@al ready', 9)).toBeNull();
  });

  it('closes on a second @', () => {
    expect(findTriggerQuery('@a@b', 4)).toBeNull();
  });

  it('respects the caret rather than the whole string', () => {
    // Caret sits right after "@al"; the rest of the line must not be consumed.
    expect(findTriggerQuery('@alice is here', 3)).toEqual({ start: 0, query: 'al' });
  });

  it('returns null with no @ at all, and clamps an out-of-range caret', () => {
    expect(findTriggerQuery('nothing here', 12)).toBeNull();
    expect(findTriggerQuery('@al', 999)).toEqual({ start: 0, query: 'al' });
    expect(findTriggerQuery('@al', -5)).toBeNull();
  });

  it('takes another trigger, which then rejects itself in the query', () => {
    expect(findTriggerQuery('hey :so', 7, ':')).toEqual({ start: 4, query: 'so' });
    expect(findTriggerQuery(':a:b', 4, ':')).toBeNull();
  });

  it('gives up on an absurdly long query', () => {
    expect(findTriggerQuery(`@${'a'.repeat(40)}`, 41)).toBeNull();
  });
});

describe('mentionPicker', () => {
  const names = ['Alice', 'Albert', 'Bob', 'Calvin', 'malice'];
  const keys = (text: string, pool: readonly string[] = names): string[] | undefined =>
    mentionPicker(text, text.length, pool)?.chips.map((c) => c.key);

  it('is null without a query under the caret, or with no match', () => {
    expect(mentionPicker('hello', 5, names)).toBeNull();
    expect(keys('@zzz')).toBeUndefined();
  });

  it('is a people picker labelled Mention', () => {
    const picker = mentionPicker('@al', 3, names)!;
    expect(picker.label).toBe('Mention');
    expect(picker.people).toBe(true);
  });

  it('puts prefix matches before substring matches, stable within a bucket, case-insensitively', () => {
    expect(keys('@al')).toEqual(['Alice', 'Albert', 'Calvin', 'malice']);
    expect(keys('@AL')).toEqual(['Alice', 'Albert', 'Calvin', 'malice']);
  });

  it('lists everyone for a bare @', () => {
    expect(keys('@')).toEqual(names);
  });

  it('puts an exact name first even when listed later', () => {
    expect(keys('@bram', ['Bramwell', 'Bram'])).toEqual(['Bram', 'Bramwell']);
  });

  it('ranks a later word start between prefix and contains', () => {
    expect(keys('@love', ['Slovenly', 'Ada Lovelace', 'Love'])).toEqual(['Love', 'Ada Lovelace', 'Slovenly']);
  });

  it('has no cap', () => {
    const many = Array.from({ length: 20 }, (_, i) => `n${i}`);
    expect(keys('@', many)).toEqual(many);
    expect(keys('@n', many)).toHaveLength(20);
  });

  it('colours each chip by its name', () => {
    const picker = mentionPicker('@al', 3, names, (n) => (n === 'Alice' ? '#ff6700' : undefined))!;
    expect(picker.chips.map((c) => c.color)).toEqual(['#ff6700', undefined, undefined, undefined]);
  });

  it('picking replaces the query and lands the caret after a trailing space', () => {
    expect(mentionPicker('hey @al', 7, names)!.chips[0]!.pick('click')).toEqual({ draft: 'hey @Alice ', caret: 11 });
  });

  it('keeps text after the caret intact', () => {
    expect(mentionPicker('hey @al there', 7, names)!.chips[0]!.pick('enter')).toEqual({ draft: 'hey @Alice  there', caret: 11 });
  });

  it('handles a name containing a space', () => {
    expect(mentionPicker('@ma', 3, ['Mary Jane'])!.chips[0]!.pick('tab')).toEqual({ draft: '@Mary Jane ', caret: 11 });
  });

  it('keeps a mention within the length limit', () => {
    const text = 'a'.repeat(CHAT_MAX_LEN - 5) + ' @al';
    const result = mentionPicker(text, text.length, names)!.chips[0]!.pick('click');
    expect((result as { draft: string }).draft).toHaveLength(CHAT_MAX_LEN);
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
