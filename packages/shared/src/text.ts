/**
 * Grapheme-aware text helpers. Pure and side-effect free; used by the
 * sanitizers here and re-exported to the renderer so there is exactly ONE
 * implementation of "split text into user-perceived characters".
 */

/**
 * Split text into user-perceived characters (grapheme clusters). `Array.from`
 * / spread split by Unicode code point, which shreds compound emoji — ZWJ
 * sequences, flags (two regional indicators), skin-tone and variation-selector
 * modifiers — into broken pieces. `Intl.Segmenter`'s default granularity is
 * 'grapheme', which keeps them whole.
 */
export function graphemes(text: string): string[] {
  return [...new Intl.Segmenter().segment(text)].map((s) => s.segment);
}

/**
 * Trim an untrusted value to at most `max` GRAPHEMES (default '' on non-strings).
 *
 * The grapheme-vs-`slice` distinction is the whole point: `clampString` cuts by
 * UTF-16 code unit, which can end a string halfway through an emoji and leave a
 * lone surrogate or a dangling ZWJ. For a field the user fills with emoji on
 * purpose that is a visible corruption, not a theoretical one.
 *
 * `\p{Cc}` (C0/C1 controls) is stripped so a status can't smuggle newlines or
 * ANSI escapes into a single-line UI row. Deliberately NOT `\p{Cf}`, which
 * includes ZWJ (U+200D) — stripping that would shatter every family/profession
 * emoji into its component parts.
 */
export function clampGraphemes(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!flat) return '';
  const glyphs = graphemes(flat);
  return glyphs.length <= max ? flat : glyphs.slice(0, max).join('').trim();
}

/**
 * Whether a string is exactly one emoji grapheme. Extended_Pictographic covers
 * emoji proper; Regional_Indicator covers flags (the same test `isEmojiOnly`
 * uses for jumbo chat messages).
 */
export function isSingleEmoji(value: string): boolean {
  if (!value) return false;
  const glyphs = graphemes(value);
  if (glyphs.length !== 1) return false;
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(glyphs[0]!);
}
