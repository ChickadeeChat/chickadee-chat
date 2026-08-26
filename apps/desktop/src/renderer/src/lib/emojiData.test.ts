import { describe, expect, it } from 'vitest';
import { EMOJI_DATABASE, getRandomEmoji, searchEmojis } from './emojiData';

describe('emojiData', () => {
  it('searchEmojis finds matching characters by name or keywords', () => {
    expect(searchEmojis('smile')).toContain('😀');
    expect(searchEmojis('rocket')).toContain('🚀');
    expect(searchEmojis('')).toEqual([]);
  });

  it('getRandomEmoji returns an emoji from the database', () => {
    const allChars = new Set(EMOJI_DATABASE.map((e) => e.char));
    for (let i = 0; i < 20; i++) {
      const emoji = getRandomEmoji();
      expect(allChars.has(emoji)).toBe(true);
    }
  });

  it('getRandomEmoji excludes the specified emoji when alternative emojis exist', () => {
    for (let i = 0; i < 20; i++) {
      const emoji = getRandomEmoji('😊');
      expect(emoji).not.toBe('😊');
    }
  });
});
