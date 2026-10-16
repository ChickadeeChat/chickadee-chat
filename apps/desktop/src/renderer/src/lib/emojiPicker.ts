import type { Picker, PickerChip } from './chatCommands';
import { findTriggerQuery, insertIntoDraft, type MentionQuery } from './chatMentions';
import { EMOJI_DATABASE, emojiForCode, searchEmojis } from './emojiData';

const primaryCodeOf = new Map(EMOJI_DATABASE.map((e) => [e.char, e.codes[0]]));

// 2+ characters, so `:)` and `:D` never open it; the word-start rule rejects `12:30` and `http:`.
function shortcodeQuery(text: string, caret: number): MentionQuery | null {
  const q = findTriggerQuery(text, caret, ':');
  return q && /^[a-z0-9_+-]{2,}$/i.test(q.query) ? q : null;
}

/** Emoji pills for the `:shortcode` being typed at `caret`, or null. Picking inserts the emoji and a space. */
export function emojiPicker(text: string, caret: number): Picker | null {
  const q = shortcodeQuery(text, caret);
  if (!q) return null;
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

/** The draft with an exact `:shortcode:` just closed at `caret` swapped for its emoji, or null. */
export function completeShortcode(text: string, caret: number): { draft: string; caret: number } | null {
  if (text[caret - 1] !== ':') return null;
  const q = shortcodeQuery(text, caret - 1);
  const char = q && emojiForCode(q.query.toLowerCase());
  if (!q || !char) return null;
  const next = insertIntoDraft(text, q.start, caret, char);
  return { draft: next.text, caret: next.caret };
}
