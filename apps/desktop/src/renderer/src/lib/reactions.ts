import { DEFAULT_QUICK_REACTIONS } from '@chickadee/shared';
import { searchEmojis } from './emojiData';
import { readSetting } from './settings';

/** The emoji a reaction picker offers for a query: the quick list while empty, else the search hits, a typed emoji first. */
export function reactionChoices(query: string): string[] {
  if (!query) {
    const list = readSetting('reactionsUseFavorites') ? readSetting('customEmojis') : readSetting('quickReactions');
    return [...new Set(list.length > 0 ? list : DEFAULT_QUICK_REACTIONS)];
  }
  return searchEmojis(query);
}

/** The shortest gap between two of our own reactions, so a held click cannot flood the room. */
export const REACT_COOLDOWN_MS = 600;
