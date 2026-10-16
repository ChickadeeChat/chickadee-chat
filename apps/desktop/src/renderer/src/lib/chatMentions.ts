/**
 * Composer-side @-mention support: finding the query under the caret and the
 * picker that ranks candidates and splices the chosen name back into the draft.
 *
 * Mention *rendering* and the "was I mentioned?" check live in `chatText.ts` —
 * this module is only about typing one.
 */

import { CHAT_MAX_LEN } from '@chickadee/shared';
import type { Picker, PickerChip } from './chatCommands';

/** Longest name a mention query can be, matching MAX_DISPLAY_NAME_LEN. */
const MAX_QUERY_LEN = 32;

export interface MentionQuery {
  /** Index of the trigger character. */
  start: number;
  /** Text typed after the trigger, up to the caret. */
  query: string;
}

/**
 * The mention (or, with another `trigger`, the `:shortcode`) being typed at `caret`, or null.
 *
 * The trigger must start a word (string start or preceded by whitespace) so an email
 * address or a mid-word `@` doesn't open the picker, and the run between it and
 * the caret must be a plain name fragment — a space or newline ends it.
 */
export function findTriggerQuery(text: string, caret: number, trigger = '@'): MentionQuery | null {
  const upto = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const at = upto.lastIndexOf(trigger);
  if (at === -1) return null;

  const before = at === 0 ? '' : upto[at - 1]!;
  if (before !== '' && !/\s/.test(before)) return null;

  const query = upto.slice(at + 1);
  if (query.length > MAX_QUERY_LEN) return null;
  // Names can contain spaces, but a query can't — otherwise the picker would
  // stay open for the rest of the sentence after an unmatched trigger.
  if (/\s/.test(query) || query.includes(trigger)) return null;

  return { start: at, query };
}

/**
 * Items for a query by name: exact, then prefix, then a later word's prefix
 * ("love" finds "Ada Lovelace"), then substring; stable within each bucket. An
 * empty query lists everything (typing a bare `@` should show who's here).
 */
export function rankByName<T>(items: readonly T[], query: string, nameOf: (item: T) => string): T[] {
  const q = query.toLowerCase();
  if (!q) return [...items];
  const buckets: T[][] = [[], [], [], []];
  for (const item of items) {
    const lower = nameOf(item).toLowerCase();
    if (lower === q) buckets[0]!.push(item);
    else if (lower.startsWith(q)) buckets[1]!.push(item);
    else if (lower.split(/\s+/).slice(1).some((word) => word.startsWith(q))) buckets[2]!.push(item);
    else if (lower.includes(q)) buckets[3]!.push(item);
  }
  return buckets.flat();
}

/**
 * The picker for the mention being typed at `caret`, or null. Picking splices
 * `@Name ` over the query, the caret landing after the trailing space so you
 * can keep typing without reopening it.
 */
export function mentionPicker(
  text: string,
  caret: number,
  names: readonly string[],
  colorOf?: (name: string) => string | undefined,
): Picker | null {
  const q = findTriggerQuery(text, caret);
  if (!q) return null;
  const chips = rankByName(names, q.query, (n) => n).map(
    (name): PickerChip => ({
      key: name,
      label: name,
      color: colorOf?.(name),
      pick: () => {
        const next = insertIntoDraft(text, q.start, caret, `@${name} `);
        return { draft: next.text, caret: next.caret };
      },
    }),
  );
  return chips.length > 0 ? { label: 'Mention', people: true, chips } : null;
}

/**
 * Splice `insert` over [start, end) and say where the caret lands after it. The
 * insert is cut, by code point, to keep the draft within CHAT_MAX_LEN: the
 * textarea's maxLength binds typing only, never a value set from code.
 */
export function insertIntoDraft(text: string, start: number, end: number, insert: string): { text: string; caret: number } {
  const head = text.slice(0, start);
  const tail = text.slice(end);
  const room = CHAT_MAX_LEN - head.length - tail.length;
  let fit = '';
  for (const ch of insert) {
    if (fit.length + ch.length > room) break;
    fit += ch;
  }
  return { text: head + fit + tail, caret: start + fit.length };
}
