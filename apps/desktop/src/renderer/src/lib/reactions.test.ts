// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS } from '@chickadee/shared';
import { emojiListKey, reactionChoices } from './reactions';
import { writeSettings } from './settings';

beforeEach(() => {
  writeSettings({ sharedEmojis: 'off', quickReactions: ['👍', '❤️', '😂'], customEmojis: [] });
});

describe('emojiListKey', () => {
  it('keeps each list its own while off, and names the shared list otherwise', () => {
    expect(emojiListKey('customEmojis')).toBe('customEmojis');
    expect(emojiListKey('quickReactions')).toBe('quickReactions');
    writeSettings({ sharedEmojis: 'quickReactions' });
    expect(emojiListKey('customEmojis')).toBe('quickReactions');
    expect(emojiListKey('quickReactions', 'customEmojis')).toBe('customEmojis');
  });
});

describe('reactionChoices', () => {
  it('offers the quick reactions for an empty query', () => {
    expect(reactionChoices('')).toEqual(['👍', '❤️', '😂']);
  });

  it('uses favorites when shared, and the defaults when the list is empty', () => {
    writeSettings({ sharedEmojis: 'customEmojis', customEmojis: ['🔥'] });
    expect(reactionChoices('')).toEqual(['🔥']);
    writeSettings({ sharedEmojis: 'off', quickReactions: [] });
    expect(reactionChoices('')).toEqual([...new Set(DEFAULT_QUICK_REACTIONS)]);
  });

  it('lists a repeated quick reaction once', () => {
    writeSettings({ quickReactions: ['👍', '👍', '❤️'] });
    expect(reactionChoices('')).toEqual(['👍', '❤️']);
  });

  it('puts a typed emoji first, without duplicating it', () => {
    const out = reactionChoices('🎉');
    expect(out[0]).toBe('🎉');
    expect(new Set(out).size).toBe(out.length);
  });

  it('searches by name', () => {
    expect(reactionChoices('fire')).toContain('🔥');
    expect(reactionChoices('qqqqzzzz')).toEqual([]);
  });
});
