const BLAZE = '#ff6700';
const RED = '#e94f55';
const YELLOW = '#e2c400';

/**
 * THE palette: offered by every color picker and the source of auto colors.
 * Every entry carries the near-black ink at >=4.6:1 and reads as a bold name
 * on both themes' chat cards.
 */
export const USER_COLORS = [
  BLAZE,
  '#14a38f', // Teal
  '#1f9ec9', // Cyan
  '#3e76e8', // Blue
  '#8a63e8', // Violet
  '#c44bc0', // Magenta
  '#d9488c', // Pink
  RED,
  '#3fa65c', // Green
  '#d9a21b', // Gold
  YELLOW,
  '#8fb02a', // Lime
  '#5cc8e6', // Sky
  '#c9a0ff', // Lavender
] as const;

// Auto colors hash onto the twelve that predate red and yellow, so adding them moved nobody's default color.
const AUTO_COLORS = USER_COLORS.filter((c) => c !== RED && c !== YELLOW);

/** The UI accent baked into theme.css as `--orange`. Must stay equal to it:
 *  matching this value is how the accent effect knows to drop its overrides
 *  and let the stylesheet's own token stand. Lowercase: call sites compare. */
export const DEFAULT_UI_ACCENT = '#e04f1a';

/** The UI-accent pickers' swatches: Deep Amber first, then the palette without Blaze (orange in the UI is only ever
 *  the brand's) and red (a red accent would paint live and primary fills like an armed confirm). */
export const UI_ACCENT_COLORS = [DEFAULT_UI_ACCENT, ...USER_COLORS.filter((c) => c !== BLAZE && c !== RED)];

/**
 * A translucent variant of a solid color, for accent glows / ambient washes.
 * `percent` is the opacity (0–100). Uses `color-mix` so it reads clearly and works
 * with any CSS color, replacing cryptic hex-alpha suffixes like `${color}70`.
 */
export function withAlpha(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/** Stable char-code hash of a seed string. */
function hashSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Deterministic identity color for a user with no accent pick: a hash of their
 * stable `userId` onto AUTO_COLORS. Pure function of the seed, so every client
 * computes the identical color with zero network traffic.
 */
export function userColor(seed: string): string {
  return AUTO_COLORS[hashSeed(seed) % AUTO_COLORS.length]!;
}

/** A user's effective display color: their explicit pick, else the deterministic auto color. */
export function resolveAccentColor(accentColor: string | null | undefined, userId: string): string {
  return accentColor || userColor(userId);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

/** WCAG relative luminance of an sRGB color. */
function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

const ON_ACCENT_LUMINANCE = relativeLuminance(hexToRgb('#070d0d'));
const ON_MEDIA_LUMINANCE = relativeLuminance(hexToRgb('#ffffff'));

/**
 * Which ink reads best on a given fill: the near-black `--on-accent` token or
 * the near-white `--on-media` token (both theme-invariant already), chosen by
 * actual contrast ratio against the fill rather than assuming dark ink always
 * wins: a peer's accent arrives off the wire and can be any hex.
 */
export function contrastInk(hex: string): string {
  const luminance = relativeLuminance(hexToRgb(hex));
  const darkInkContrast = contrastRatio(luminance, ON_ACCENT_LUMINANCE);
  const lightInkContrast = contrastRatio(luminance, ON_MEDIA_LUMINANCE);
  return lightInkContrast > darkInkContrast ? 'var(--on-media)' : 'var(--on-accent)';
}

/**
 * Resolves the raw hex ink color (#070d0d or #ffffff) for high contrast on a
 * given hex fill, suitable for setting the root CSS custom property `--on-accent`.
 */
export function resolveOnAccent(hex: string): string {
  const luminance = relativeLuminance(hexToRgb(hex));
  const darkInkContrast = contrastRatio(luminance, ON_ACCENT_LUMINANCE);
  const lightInkContrast = contrastRatio(luminance, ON_MEDIA_LUMINANCE);
  return lightInkContrast > darkInkContrast ? '#ffffff' : '#070d0d';
}
