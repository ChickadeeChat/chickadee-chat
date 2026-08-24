/**
 * The soundboard icon allowlist — the NAME half of a deliberate split.
 *
 * A clip's icon travels to peers on `SoundboardClipMeta.icon`, so the set of
 * legal names has to be validated in `sanitize.ts`, which lives here in shared
 * and is consumed by the Bun signaling server. `lucide-react` can never be
 * imported into this package (it's React, and the server has no DOM), so the
 * names live here and the name -> component map lives in the renderer's own
 * `lib/soundboardIcons.ts`. That map is annotated `Record<SoundboardIconName,
 * LucideIcon>`, which makes `npm run typecheck` fail on both a missing key and
 * an unknown one — that annotation IS the anti-drift guard, so don't relax it
 * to `satisfies` or let it be inferred.
 *
 * Every name below is a canonical lucide icon id, verified against the 1713
 * ids lucide-react declares. Two traps worth knowing: `waves` and `train` still
 * resolve as JS exports but are DEPRECATED ALIASES rather than canonical ids —
 * use `waves-horizontal` / `train-front`. Verify any addition the same way
 * rather than trusting that the PascalCase export exists.
 *
 * `ban` and `music-2` are deliberately absent: the picker uses `Ban` for its
 * "None" cell and `Music2` as the render fallback, so keeping them un-pickable
 * means "no icon" can never be mimicked by a chosen one.
 */

/**
 * Ceiling on an untrusted icon name's length, checked BEFORE the set lookup so
 * a megabyte string is rejected without being hashed. Comfortably above the
 * longest name in the list (`waves-horizontal`, 16).
 */
export const MAX_SOUNDBOARD_ICON_NAME_LEN = 32;

/**
 * The 160 pickable icons, grouped by theme and sorted within each group — the
 * picker renders them in exactly this order, so browsing keeps related icons
 * adjacent. Deliberately NOT sorted globally: alphabetical would scatter
 * `bell` between `beer` and `bird`, and the picker's search box already covers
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

/** One of the allowlisted icon names. */
export type SoundboardIconName = (typeof SOUNDBOARD_ICON_NAMES)[number];

/** O(1) membership lookup for the sanitizer. */
export const SOUNDBOARD_ICON_NAME_SET: ReadonlySet<string> = new Set(SOUNDBOARD_ICON_NAMES);
