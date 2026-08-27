// Ids only: the geometry lives in styles.css as `[data-tile-pattern='<id>']`
// mask rules, so the wire and the settings file carry one short string.
export const TILE_PATTERNS = [
  { id: 'none', label: 'None' },
  { id: 'jigsaw', label: 'Jigsaw' },
  { id: 'hideout', label: 'Hideout' },
  { id: 'food', label: 'I Like Food' },
  { id: 'wiggle', label: 'Wiggle' },
  { id: 'tictactoe', label: 'Tic Tac Toe' },
  { id: 'aztec', label: 'Aztec' },
  { id: 'circuit', label: 'Circuit Board' },
  { id: 'clouds', label: 'Endless Clouds' },
  { id: 'diamonds', label: 'Overlapping Diamonds' },
  { id: 'leaves', label: 'Leaves' },
  { id: 'rain', label: 'Rain' },
  { id: 'constellation', label: 'Constellation' },
  { id: 'hexagons', label: 'Hexagons' },
  { id: 'cubes', label: 'Isometric' },
  { id: 'waves', label: 'Waves' },
  { id: 'sparkles', label: 'Sparkles' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'dots', label: 'Dots' },
  { id: 'moroccan', label: 'Moroccan' },
] as const;

export type TilePatternId = (typeof TILE_PATTERNS)[number]['id'];

const VALID_PATTERN_IDS = new Set<string>(TILE_PATTERNS.map((p) => p.id));

export function sanitizeTilePattern(value: unknown): TilePatternId {
  if (typeof value !== 'string') return 'none';
  const trimmed = value.trim().toLowerCase();
  return VALID_PATTERN_IDS.has(trimmed) ? (trimmed as TilePatternId) : 'none';
}
