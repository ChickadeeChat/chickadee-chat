import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS, isSingleEmoji } from '@chickadee/shared';
import { EMOJI_NAMES } from './emojiNames';
import { GROUPS, EMOJI_DATABASE, emojiForCode, getRandomEmoji, searchEmojis } from './emojiData';

describe('emojiData', () => {
  it('holds only emoji a received reaction accepts, as do the default quick reactions', () => {
    const all = [...GROUPS.flatMap((g) => g.emojis), ...DEFAULT_QUICK_REACTIONS];
    expect(all.filter((e) => !isSingleEmoji(e))).toEqual([]);
  });

  it('defines 6 populated groups with required metadata', () => {
    expect(GROUPS).toHaveLength(6);
    for (const cat of GROUPS) {
      expect(cat.id).toBeTruthy();
      expect(cat.name).toBeTruthy();
      expect(cat.icon).toBeTruthy();
      expect(cat.emojis.length).toBeGreaterThan(0);
    }
  });

  it('searchEmojis finds matching characters by name or keywords across groups', () => {
    expect(searchEmojis('smile')).toContain('😀');
    expect(searchEmojis('rocket')).toContain('🚀');
    expect(searchEmojis('dog')).toContain('🐶');
    expect(searchEmojis('burger')).toContain('🍔');
    expect(searchEmojis('game')).toContain('🎮');
    expect(searchEmojis('heart')).toContain('❤️');
    expect(searchEmojis('')).toEqual([]);
  });

  it('every emoji has a shortcode entry and no CLDR filler keyword', () => {
    for (const cat of GROUPS) {
      for (const char of cat.emojis) expect(EMOJI_NAMES[char]?.[0]).toBeTruthy();
    }
    const keywords = EMOJI_DATABASE.flatMap((e) => e.keywords);
    for (const filler of ['loudly', 'face', '143', 'ily', 'emoji']) expect(keywords).not.toContain(filler);
    const aliases = EMOJI_DATABASE.flatMap((e) => e.codes.slice(1));
    expect(aliases.filter((c) => c.split('_').length >= 5)).toEqual([]);
  });

  it('every code names one emoji', () => {
    const owner = new Map<string, string>();
    const duplicates: string[] = [];
    for (const e of EMOJI_DATABASE) {
      for (const c of e.codes) {
        if (owner.has(c)) duplicates.push(`${c}: ${owner.get(c)} ${e.char}`);
        else owner.set(c, e.char);
      }
    }
    expect(duplicates).toEqual([]);
    expect(emojiForCode('email')).toBe('✉️');
    expect(searchEmojis('email')).toContain('📧');
  });

  it('searchEmojis puts a typed emoji first, once, even when the table lacks it', () => {
    expect(searchEmojis('🫠')).toEqual(['🫠']);
    const hits = searchEmojis('😭');
    expect(hits[0]).toBe('😭');
    expect(hits.filter((h) => h === '😭')).toHaveLength(1);
  });

  it('searchEmojis ranks shortcodes first and ignores name fragments', () => {
    expect(searchEmojis('sob')[0]).toBe('😭');
    expect(searchEmojis(':sob:')[0]).toBe('😭');
    expect(searchEmojis('loudly')).not.toContain('😭');
    expect(searchEmojis('joy')[0]).toBe('😂');
    expect(searchEmojis('thumbsup')[0]).toBe('👍');
    expect(searchEmojis('+1')[0]).toBe('👍');
    expect(searchEmojis('sus')).toContain('🤨');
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
