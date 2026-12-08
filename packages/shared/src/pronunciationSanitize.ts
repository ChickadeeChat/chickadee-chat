/** The personal pronunciation list's bounds + sanitizer, run at load and Import. All pure. */
import { clampString } from './sanitize';

export const PRONUNCIATIONS_MAX = 100;
export const PRONUNCIATION_WORD_MAX = 40;
export const PRONUNCIATION_SAY_AS_MAX = 80;
export const PRONUNCIATION_WORD_RE = /^[A-Za-z0-9_']{1,40}$/;
export const PRONUNCIATION_SAY_AS_RE = /^[A-Za-z' -]+$/;

export const PRONUNCIATION_GROUP_NAME_MAX = 40;
export const PRONUNCIATION_GROUPS_MAX = 20;

/** Words before the first heading are loose; a heading owns the words after it. Groups are display only. */
export type PronunciationItem = { word: string; sayAs: string } | { group: string; collapsed?: true };

export const isPronunciationWord = (item: PronunciationItem): item is { word: string; sayAs: string } => 'word' in item;

/** A personal pronunciation list: plain-letter respellings by word (deduped by lowercased word, first wins) and group headings. Never throws. */
export function sanitizePronunciations(value: unknown): PronunciationItem[] {
  if (!Array.isArray(value)) return [];
  const out: PronunciationItem[] = [];
  const seen = new Set<string>();
  const seenGroups = new Set<string>();
  let words = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    if ('group' in entry) {
      const name = clampString((entry as { group?: unknown }).group, PRONUNCIATION_GROUP_NAME_MAX);
      const gkey = name.toLowerCase();
      if (!name || seenGroups.has(gkey) || seenGroups.size >= PRONUNCIATION_GROUPS_MAX) continue;
      seenGroups.add(gkey);
      out.push((entry as { collapsed?: unknown }).collapsed === true ? { group: name, collapsed: true } : { group: name });
      continue;
    }
    if (words >= PRONUNCIATIONS_MAX) continue;
    const { word, sayAs } = entry as { word?: unknown; sayAs?: unknown };
    if (typeof word !== 'string' || typeof sayAs !== 'string') continue;
    const say = sayAs.trim();
    if (!PRONUNCIATION_WORD_RE.test(word) || say.length > PRONUNCIATION_SAY_AS_MAX || !PRONUNCIATION_SAY_AS_RE.test(say)) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words++;
    out.push({ word, sayAs: say });
  }
  return out;
}
