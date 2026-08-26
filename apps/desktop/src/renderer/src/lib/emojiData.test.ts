import { describe, expect, it } from 'vitest';
import { CATEGORIES, EMOJI_DATABASE, getRandomEmoji, searchEmojis } from './emojiData';

describe('emojiData', () => {
  it('defines 6 populated categories with required metadata', () => {
    expect(CATEGORIES).toHaveLength(6);
    for (const cat of CATEGORIES) {
      expect(cat.id).toBeTruthy();
      expect(cat.name).toBeTruthy();
      expect(cat.icon).toBeTruthy();
      expect(cat.emojis.length).toBeGreaterThan(0);
    }
  });

  it('searchEmojis finds matching characters by name or keywords across categories', () => {
    expect(searchEmojis('smile')).toContain('😀');
    expect(searchEmojis('rocket')).toContain('🚀');
    expect(searchEmojis('dog')).toContain('🐶');
    expect(searchEmojis('burger')).toContain('🍔');
    expect(searchEmojis('game')).toContain('🎮');
    expect(searchEmojis('heart')).toContain('❤️');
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
