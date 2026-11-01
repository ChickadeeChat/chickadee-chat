import { SOMEONE } from './peerBoxes';

const graphemes = new Intl.Segmenter();

/** The first grapheme, so an emoji name keeps its whole emoji; '?' for a name that has not opened. */
export function initialOf(name: string): string {
  if (name === SOMEONE) return '?';
  const first = graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment;
  if (!first) return '?';
  const upper = first.toUpperCase();
  // 'ß' uppercases to 'SS': two letters is no longer an initial.
  return upper.length === first.length ? upper : first;
}
