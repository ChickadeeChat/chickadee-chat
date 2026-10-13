import { describe, expect, it } from 'vitest';
import { matchChatMessages, matchThreads, shouldToggleSearchShortcut, snippetAround, stepMatch } from './chatSearch';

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

describe('shouldToggleSearchShortcut', () => {
  const base = { key: 'f', ctrlOrMeta: true, activeIsTextEntry: false, activeInPanel: false };

  it('opens when focus has fallen to the body', () => {
    // THE regression: clicking the log or drag-selecting a message moves focus
    // to <body>, which is why a panel-scoped onKeyDown silently stopped working
    // after any interaction until the panel was toggled.
    expect(shouldToggleSearchShortcut(base)).toBe(true);
  });

  it('fires from a text field inside the panel', () => {
    // Two cases at once: reaching for search from the composer (the normal way
    // in), and pressing it again with the caret in the search input itself —
    // which is what lets the same shortcut close the bar.
    expect(
      shouldToggleSearchShortcut({ ...base, activeIsTextEntry: true, activeInPanel: true }),
    ).toBe(true);
  });

  it('leaves Ctrl+F alone while typing in a field outside the panel', () => {
    expect(
      shouldToggleSearchShortcut({ ...base, activeIsTextEntry: true, activeInPanel: false }),
    ).toBe(false);
  });

  it('opens when focus is on a non-text element outside the panel', () => {
    expect(shouldToggleSearchShortcut({ ...base, activeInPanel: false })).toBe(true);
  });

  it('accepts Cmd+F and an uppercase key', () => {
    expect(shouldToggleSearchShortcut({ ...base, key: 'F' })).toBe(true);
  });

  it('ignores F without a modifier, and other modified keys', () => {
    expect(shouldToggleSearchShortcut({ ...base, ctrlOrMeta: false })).toBe(false);
    expect(shouldToggleSearchShortcut({ ...base, key: 'g' })).toBe(false);
    expect(shouldToggleSearchShortcut({ ...base, key: 'Enter' })).toBe(false);
  });
});

describe('matchThreads', () => {
  const t = (key: string, ...lines: string[]) => ({ key, messages: lines.map((text, i) => ({ id: `${key}${i}`, text })) });
  const names: Record<string, string> = { a: 'Alice', b: 'Bob' + String.fromCharCode(10) + 'Buddy', c: 'Cy' };
  const namesOf = (x: { key: string }) => names[x.key]!;
  const threads = [t('a', 'ship it', 'shipped'), t('b', 'hello'), t('c', 'ship')];

  it('hits the newest matching line and keeps input order', () => {
    expect(matchThreads(threads, 'SHIP', namesOf).map((m) => [m.thread.key, m.hitId])).toEqual([
      ['a', 'a1'],
      ['c', 'c0'],
    ]);
  });

  it('matches names and nicknames with a null hit', () => {
    expect(matchThreads(threads, 'bob', namesOf).map((m) => [m.thread.key, m.hitId])).toEqual([['b', null]]);
    expect(matchThreads(threads, 'buddy', namesOf)).toHaveLength(1);
  });

  it('does not turn a name query into line hits', () => {
    expect(matchThreads([t('a', 'x', 'y')], 'alice', namesOf)[0]!.hitId).toBeNull();
  });

  it('returns nothing for a blank query', () => {
    expect(matchThreads(threads, '  ', namesOf)).toEqual([]);
  });
});

describe('snippetAround', () => {
  it('leaves a match near the start alone', () => {
    expect(snippetAround('hello world', 'world')).toBe('hello world');
  });

  it('leads with an ellipsis when the match is deep', () => {
    const text = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa needle tail';
    expect(snippetAround(text, 'NEEDLE')).toBe('…' + text.slice(37 - 16));
  });
});
