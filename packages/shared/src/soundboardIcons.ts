/**
 * The NAME half of a deliberate split: `lucide-react` can never be imported
 * into shared (it is React, and the Bun signaling server has no DOM), yet
 * `sanitize.ts` lives here and must validate what peers send. So the names live
 * here and the name -> component map lives in the renderer. That map is
 * annotated `Record<SoundboardIconName, LucideIcon>`, which fails typecheck on
 * both a missing and an unknown key — that annotation IS the anti-drift guard,
 * so do not relax it to `satisfies` or let it be inferred.
 *
 * Every name is a canonical lucide id. Trap: `waves` and `train` still resolve
 * as JS exports but are DEPRECATED ALIASES — the real ids are
 * `waves-horizontal` / `train-front`. Verify any addition against the canonical
 * ids rather than trusting that the PascalCase export exists.
 *
 * `ban` and `music-2` are deliberately absent: the picker uses them for its
 * "None" cell and the render fallback, so "no icon" can never be mimicked by a
 * chosen one.
 */

/** Checked BEFORE the set lookup, so a megabyte string is rejected without being hashed. */
export const MAX_SOUNDBOARD_ICON_NAME_LEN = 32;

/**
 * Grouped by theme and sorted within each group — the picker renders them in
 * exactly this order. Deliberately NOT sorted globally: alphabetical would
 * scatter `bell` between `beer` and `bird`, and the search box already covers
 * "I know the name I want".
 */
export const SOUNDBOARD_ICON_NAMES = [
  // sound & music
  'audio-lines',
  'audio-waveform',
  'bell',
  'bell-off',
  'bell-ring',
  'cassette-tape',
  'disc-3',
  'disc-album',
  'drum',
  'ear',
  'guitar',
  'headphones',
  'megaphone',
  'mic',
  'mic-off',
  'music',
  'music-3',
  'music-4',
  'piano',
  'podcast',
  'radio',
  'siren',
  'speaker',
  'volume-1',
  'volume-2',
  'volume-x',
  // impact
  'atom',
  'axe',
  'biohazard',
  'bomb',
  'crosshair',
  'flame',
  'radiation',
  'rocket',
  'shield',
  'sparkles',
  'star',
  'swords',
  'target',
  'tornado',
  'triangle-alert',
  'waves-horizontal',
  'wind',
  'zap',
  'zap-off',
  // reactions
  'angry',
  'annoyed',
  'baby',
  'brain',
  'eye',
  'frown',
  'hand',
  'handshake',
  'heart',
  'heart-crack',
  'laugh',
  'meh',
  'smile',
  'smile-plus',
  'thumbs-down',
  'thumbs-up',
  // party
  'alarm-clock',
  'award',
  'cake',
  'crown',
  'drama',
  'gift',
  'medal',
  'party-popper',
  'sparkle',
  'ticket',
  'trophy',
  'wand-sparkles',
  // creatures
  'bird',
  'bone',
  'bug',
  'cat',
  'dog',
  'egg',
  'feather',
  'fish',
  'ghost',
  'panda',
  'paw-print',
  'rabbit',
  'rat',
  'shell',
  'skull',
  'snail',
  'squirrel',
  'turtle',
  'worm',
  // food
  'apple',
  'banana',
  'beer',
  'candy',
  'cherry',
  'coffee',
  'cookie',
  'donut',
  'drumstick',
  'ice-cream-cone',
  'lollipop',
  'milk',
  'pizza',
  'popcorn',
  'sandwich',
  'soup',
  // travel
  'anchor',
  'bike',
  'bus',
  'car',
  'footprints',
  'plane',
  'sailboat',
  'ship',
  'tractor',
  'train-front',
  'truck',
  // weather & nature
  'cloud',
  'cloud-lightning',
  'cloud-rain',
  'droplet',
  'flower',
  'leaf',
  'moon',
  'mountain',
  'rainbow',
  'snowflake',
  'sun',
  'sunrise',
  'sunset',
  'umbrella',
  // tools & tech
  'bot',
  'camera',
  'cpu',
  'dna',
  'film',
  'flag',
  'flask-conical',
  'hammer',
  'key',
  'laptop',
  'lightbulb',
  'lock',
  'magnet',
  'microscope',
  'satellite',
  'wrench',
  // play
  'castle',
  'club',
  'diamond',
  'dice-5',
  'dices',
  'gamepad',
  'gamepad-2',
  'hand-metal',
  'joystick',
  'puzzle',
  'spade',
] as const;

export type SoundboardIconName = (typeof SOUNDBOARD_ICON_NAMES)[number];

export const SOUNDBOARD_ICON_NAME_SET: ReadonlySet<string> = new Set(SOUNDBOARD_ICON_NAMES);
