/**
 * The canonical way to name one soundboard clip across the two sources that
 * can produce one: a bundled preset (id) and a user/peer clip (content hash).
 *
 * `soundboardPlayer`'s decode cache needs this composite — a preset id and a
 * custom hash could theoretically collide — and `soundboardSections` needs the
 * same string as a tile's stable identity for React keys and search dedupe.
 * Rather than let both invent their own `${source}:${id}`, it lives here.
 */

/** The two places a playable clip can come from. Bundled presets never sync; custom clips are content-hash-addressed. */
export type SoundboardClipSource = 'preset' | 'custom';

/** Format a clip reference. Purely a runtime key — nothing persists or parses one back. */
export function clipRef(source: SoundboardClipSource, id: string): string {
  return `${source}:${id}`;
}
