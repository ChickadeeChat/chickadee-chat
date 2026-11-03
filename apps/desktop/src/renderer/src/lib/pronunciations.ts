import type { PersistedSettings } from '@chickadee/shared';

type Entries = PersistedSettings['pronunciations'];

let lastEntries: Entries | null = null;
let lastRe: RegExp | null = null;
let lastSayAs = new Map<string, string>();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(entries: Entries): RegExp {
  if (entries !== lastEntries) {
    lastSayAs = new Map(entries.map((e) => [e.word.toLowerCase(), e.sayAs]));
    const alts = entries.map((e) => escapeRe(e.word)).sort((a, b) => b.length - a.length);
    lastRe = new RegExp(`(?<![\\w'])(${alts.join('|')})('s|s|es)?(?![\\w'])`, 'gi');
    lastEntries = entries;
  }
  return lastRe!;
}

/** Swaps each listed word, whole and case-insensitive, for its respelling, keeping a possessive or plural ending. */
export function applyPronunciations(text: string, entries: Entries): string {
  if (entries.length === 0) return text;
  return text.replace(compile(entries), (_m, word: string, ending?: string) => `${lastSayAs.get(word.toLowerCase())}${ending ?? ''}`);
}
