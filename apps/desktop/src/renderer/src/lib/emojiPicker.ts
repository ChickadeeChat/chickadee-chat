import type { Picker, PickerChip } from './chatCommands';
import { insertIntoDraft } from './chatMentions';
import { EMOJI_DATABASE, emojiForCode, searchEmojis } from './emojiData';

const primaryCodeOf = new Map(EMOJI_DATABASE.map((e) => [e.char, e.codes[0]]));

// The `:` may follow an emoji or punctuation but not a letter, digit or colon (`12:30`, `http:`, `C:`); no length cap, a run longer than every code just finds nothing.
function shortcodeAt(text: string, caret: number): { start: number; query: string } | null {
  const upto = text.slice(0, caret);
  const start = upto.lastIndexOf(':');
  if (start === -1 || /[\p{L}\p{N}:]$/u.test(upto.slice(0, start))) return null;
  const query = upto.slice(start + 1);
  return /^[a-z0-9_+-]+$/i.test(query) ? { start, query } : null;
}

/** Emoji pills for the `:shortcode` being typed at `caret`, or null. Picking inserts the emoji and a space. */
export function emojiPicker(text: string, caret: number): Picker | null {
  const q = shortcodeAt(text, caret);
  // A letter or digit then one more character, so `:)`, `:D` and `:-p` never open it and Enter sends them.
  if (!q || !/^[a-z0-9]./i.test(q.query)) return null;
  const chips = searchEmojis(q.query)
    .slice(0, 24)
    .map(
      (char): PickerChip => ({
        key: char,
        label: `${char} :${primaryCodeOf.get(char)}:`,
        pick: () => {
          const next = insertIntoDraft(text, q.start, caret, `${char} `);
          return { draft: next.text, caret: next.caret };
        },
      }),
    );
  return chips.length > 0 ? { label: 'Emoji', chips } : null;
}

/** The draft with an exact `:shortcode:` of any length just closed at `caret` swapped for its emoji, or null. */
export function completeShortcode(text: string, caret: number): { draft: string; caret: number } | null {
  if (text[caret - 1] !== ':') return null;
  const q = shortcodeAt(text, caret - 1);
  const char = q && emojiForCode(q.query.toLowerCase());
  if (!q || !char) return null;
  const next = insertIntoDraft(text, q.start, caret, char);
  return { draft: next.text, caret: next.caret };
}
