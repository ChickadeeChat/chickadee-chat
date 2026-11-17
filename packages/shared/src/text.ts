/** Grapheme-aware text helpers, re-exported to the renderer so there is exactly ONE implementation. */

/**
 * `Array.from`/spread split by code point, which shreds compound emoji: ZWJ
 * sequences, flags, skin-tone and variation-selector modifiers: into broken
 * pieces. `Intl.Segmenter` defaults to grapheme granularity, keeping them whole.
 */
export function graphemes(text: string): string[] {
  return [...new Intl.Segmenter().segment(text)].map((s) => s.segment);
}

/**
 * Clamps by GRAPHEME, and that distinction is the whole point: `clampString`
 * cuts by UTF-16 code unit, which can end a string halfway through an emoji and
 * leave a lone surrogate or dangling ZWJ: a visible corruption for a field
 * people fill with emoji on purpose.
 *
 * Strips `\p{Cc}` (C0/C1 controls) so a status can't smuggle newlines or ANSI
 * escapes into a single-line row, and `\p{Bidi_Control}` so it can't reorder
 * the text beside it. Deliberately NOT `\p{Cf}`, which includes ZWJ
 * (U+200D): stripping that would shatter every family/profession emoji.
 */
export function clampGraphemes(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\p{Cc}/gu, ' ').replace(/\p{Bidi_Control}/gu, '').replace(/\s+/gu, ' ').trim();
  if (!flat) return '';
  const glyphs = graphemes(flat);
  return glyphs.length <= max ? flat : glyphs.slice(0, max).join('').trim();
}

const segmenter = new Intl.Segmenter();

/** Extended_Pictographic covers emoji proper; a flag is a regional-indicator pair, and a keycap is neither. */
export function isSingleEmoji(value: string): boolean {
  // Only the first grapheme is segmented, so a megabyte string costs no more than an emoji.
  if (!value || segmenter.segment(value).containing(0)?.segment !== value) return false;
  return /\p{Extended_Pictographic}|^\p{Regional_Indicator}{2}$|^[#*0-9]\uFE0F?\u20E3$/u.test(value);
}
