// Ids only: the geometry lives in styles.css as `[data-tile-pattern='<id>']`
// mask rules, so the wire and the settings file carry one short string.
export const TILE_PATTERNS = [
  { id: 'none', label: 'None' },
  { id: 'tictactoe', label: 'Tic Tac Toe' },
  { id: 'leaves', label: 'Leaves' },
  { id: 'cubes', label: 'Isometric' },
  { id: 'stars', label: 'Stars' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'dots', label: 'Dots' },
] as const;

export type TilePatternId = (typeof TILE_PATTERNS)[number]['id'];

const VALID_PATTERN_IDS = new Set<string>(TILE_PATTERNS.map((p) => p.id));

export function sanitizeTilePattern(value: unknown): TilePatternId {
  if (typeof value !== 'string') return 'none';
  const trimmed = value.trim().toLowerCase();
  return VALID_PATTERN_IDS.has(trimmed) ? (trimmed as TilePatternId) : 'none';
}
