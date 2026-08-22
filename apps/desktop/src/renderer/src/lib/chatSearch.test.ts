import { describe, expect, it } from 'vitest';
import { matchChatMessages, stepMatch } from './chatSearch';

const msgs = [
  { id: 'a', text: 'the build passes CI', senderName: 'Alice' },
  { id: 'b', text: 'nice work', senderName: 'Bob' },
  { id: 'c', text: 'CI is green now', senderName: 'Casper' },
  { id: 'd', text: 'see https://example.com/a(b)', senderName: 'Dana' },
];

describe('matchChatMessages', () => {
  it('matches message text, in log order', () => {
    expect(matchChatMessages(msgs, 'CI')).toEqual(['a', 'c']);
  });

  it('is case-insensitive', () => {
    expect(matchChatMessages(msgs, 'ci')).toEqual(['a', 'c']);
    expect(matchChatMessages(msgs, 'NICE')).toEqual(['b']);
  });

  it('matches the sender name too', () => {
    expect(matchChatMessages(msgs, 'casper')).toEqual(['c']);
  });

  it('returns nothing for an empty or whitespace query', () => {
    expect(matchChatMessages(msgs, '')).toEqual([]);
    expect(matchChatMessages(msgs, '   ')).toEqual([]);
  });

  it('treats regex metacharacters literally', () => {
    // A pasted URL is full of these; treating the query as a pattern would
    // either throw or match everything.
    expect(matchChatMessages(msgs, 'a(b)')).toEqual(['d']);
    expect(matchChatMessages(msgs, '.*')).toEqual([]);
    expect(matchChatMessages(msgs, '[')).toEqual([]);
  });

  it('uses a live name resolver over the stored snapshot when given one', () => {
    // Senders can be renamed, and search should follow the name shown now.
    const resolve = (m: { id: string }): string => (m.id === 'a' ? 'Renamed' : 'Other');
    expect(matchChatMessages(msgs, 'renamed', resolve)).toEqual(['a']);
    expect(matchChatMessages(msgs, 'alice', resolve)).toEqual([]);
  });

  it('handles an empty log', () => {
    expect(matchChatMessages([], 'anything')).toEqual([]);
  });
});

describe('stepMatch', () => {
  it('steps forward and wraps', () => {
    expect(stepMatch(3, 0, 1)).toBe(1);
    expect(stepMatch(3, 2, 1)).toBe(0);
  });

  it('steps backward and wraps', () => {
    expect(stepMatch(3, 1, -1)).toBe(0);
    expect(stepMatch(3, 0, -1)).toBe(2);
  });

  it('reports -1 when there is nothing to step through', () => {
    expect(stepMatch(0, -1, 1)).toBe(-1);
    expect(stepMatch(0, 0, -1)).toBe(-1);
  });

  it('starts at the first hit when stepping forward from -1', () => {
    expect(stepMatch(3, -1, 1)).toBe(0);
  });
});
