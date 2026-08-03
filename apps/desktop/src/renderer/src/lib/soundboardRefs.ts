/**
 * The canonical way to name one soundboard clip across the two sources that
 * can produce one: a bundled preset (id) and a user/peer clip (content hash).
 *
 * `soundboardPlayer`'s decode cache already needed this composite — a preset id
 * and a custom hash could theoretically collide — and the recent-clips list
 * needs to persist references that survive a restart. Rather than let three
 * places invent the same `${source}:${id}` string, it lives here with a parser,
 * because anything read back from disk or from a peer is untrusted and must be
 * able to FAIL to parse rather than silently yield a half-valid clip.
 */

/** The two places a playable clip can come from. Bundled presets never sync; custom clips are content-hash-addressed. */
export type SoundboardClipSource = 'preset' | 'custom';

const SOURCES: readonly SoundboardClipSource[] = ['preset', 'custom'];

/** Format a clip reference. The id is appended verbatim — see parseClipRef for why that's safe. */
export function clipRef(source: SoundboardClipSource, id: string): string {
  return `${source}:${id}`;
}

/**
 * Parse a clip reference, or null if it isn't one.
 *
 * Splits on the FIRST colon only, so an id containing a colon keeps its tail
 * intact. Today no id can (preset ids come from filenames, custom ids are hex
 * digests), but the alternative — splitting on every colon — would silently
 * truncate rather than reject, which is the worse failure for a value being
 * read back off disk.
 */
export function parseClipRef(ref: unknown): { source: SoundboardClipSource; id: string } | null {
  if (typeof ref !== 'string') return null;
  const sep = ref.indexOf(':');
  if (sep <= 0 || sep === ref.length - 1) return null;
  const source = ref.slice(0, sep) as SoundboardClipSource;
  if (!SOURCES.includes(source)) return null;
  return { source, id: ref.slice(sep + 1) };
}

/** How many recently-triggered clips the popover surfaces. Small on purpose — it's a shortcut row, not a history. */
export const RECENT_CLIPS_CAP = 6;

/**
 * Push `ref` to the front of the recents list. An already-present ref MOVES
 * rather than duplicating, so the list is a true most-recent-first set. Pure
 * and non-mutating: the caller persists the result.
 */
export function updateRecentRefs(recent: readonly string[], ref: string, cap: number = RECENT_CLIPS_CAP): string[] {
  if (cap <= 0) return [];
  return [ref, ...recent.filter((r) => r !== ref)].slice(0, cap);
}
