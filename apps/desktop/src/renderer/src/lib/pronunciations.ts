import { isPronunciationWord, type PersistedSettings } from '@chickadee/shared';

type Entries = PersistedSettings['pronunciations'];

let lastEntries: Entries | null = null;
let lastRe: RegExp | null = null;
let lastSayAs = new Map<string, string>();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Null when the list has no words: an empty alternation would match the empty string.
function compile(entries: Entries): RegExp | null {
  if (entries !== lastEntries) {
    const words = entries.filter(isPronunciationWord);
    lastSayAs = new Map(words.map((e) => [e.word.toLowerCase(), e.sayAs]));
    const alts = words.map((e) => escapeRe(e.word)).sort((a, b) => b.length - a.length);
    lastRe = words.length === 0 ? null : new RegExp(`(?<![\\w'])(${alts.join('|')})('s|s|es)?(?![\\w'])`, 'gi');
    lastEntries = entries;
  }
  return lastRe;
}

/** Swaps each listed word, whole and case-insensitive, for its respelling, keeping a possessive or plural ending. */
export function applyPronunciations(text: string, entries: Entries): string {
  const re = compile(entries);
  if (!re) return text;
  return text.replace(re, (_m, word: string, ending?: string) => `${lastSayAs.get(word.toLowerCase())}${ending ?? ''}`);
}
