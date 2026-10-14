import { DEFAULT_QUICK_REACTIONS } from '@chickadee/shared';
import { leadingEmoji } from './customStatus';
import { searchEmojis } from './emojiData';
import { readSetting } from './settings';

/** The emoji a reaction picker offers for a query: the quick list while empty, else a typed emoji first, then the search hits. */
export function reactionChoices(query: string): string[] {
  if (!query) {
    const list = readSetting('reactionsUseFavorites') ? readSetting('customEmojis') : readSetting('quickReactions');
    return [...new Set(list.length > 0 ? list : DEFAULT_QUICK_REACTIONS)];
  }
  const typed = leadingEmoji(query)?.emoji;
  return [...new Set([...(typed ? [typed] : []), ...searchEmojis(query)])];
}

/** The shortest gap between two of our own reactions, so a held click cannot flood the room. */
export const REACT_COOLDOWN_MS = 600;
