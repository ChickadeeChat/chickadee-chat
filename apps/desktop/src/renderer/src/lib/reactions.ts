import { DEFAULT_QUICK_REACTIONS, type PersistedSettings } from '@chickadee/shared';
import { searchEmojis } from './emojiData';
import { readSetting } from './settings';

export type EmojiListKey = 'customEmojis' | 'quickReactions';

/** The stored list a feature reads and edits: its own, or the shared one. */
export function emojiListKey(own: EmojiListKey, shared: PersistedSettings['sharedEmojis'] = readSetting('sharedEmojis')): EmojiListKey {
  return shared === 'off' ? own : shared;
}

/** The emoji a reaction picker offers for a query: the quick list while empty, else the search hits, a typed emoji first. */
export function reactionChoices(query: string): string[] {
  if (!query) {
    const list = readSetting(emojiListKey('quickReactions'));
    return [...new Set(list.length > 0 ? list : DEFAULT_QUICK_REACTIONS)];
  }
  return searchEmojis(query);
}

/** The shortest gap between two of our own reactions, so a held click cannot flood the room. */
export const REACT_COOLDOWN_MS = 600;
