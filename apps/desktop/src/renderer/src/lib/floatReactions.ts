import type { SoundboardIconName } from '@chickadee/shared';

/**
 * Placement math for the floating reaction particles.
 *
 * Kept free of the DOM (plain rects in, plain numbers out, the same split as
 * `main/windowSize.ts`) so the clamping and fallback rules are unit-testable;
 * `useChat` does the one `getBoundingClientRect` read per spawn and hands
 * the results here. Randomness is injected rather than drawn internally, so a
 * test can pin an exact particle.
 */

/** A plain, DOM-free rectangle in viewport coordinates. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where one particle spawns and how far it travels, in `.app`-relative units. */
export interface FloatPlan {
  /** Horizontal spawn point, as a % of the shell's width. */
  x: number;
  /** Spawn height above the shell's bottom edge, in px. */
  bottom: number;
  /** Rise distance in px. */
  rise: number;
}

/** Leaves the particle finishing inside the shell rather than under the title bar. */
const RISE_TOP_MARGIN = 48;
/** Short enough to look deliberate in a tiny window, not a twitch. */
export const MIN_RISE = 160;
/** Past this the particle outruns its own fade and just vanishes mid-air. */
export const MAX_RISE = 460;
/** Un-anchored spawn height, just above the control bar, the old behavior. */
const FALLBACK_BOTTOM = 80;
/** Horizontal band of the stage an un-anchored particle can spawn in. */
const SPREAD_MIN = 0.2;
const SPREAD_RANGE = 0.6;
/** Max jitter applied to the anchored x, in % of shell width (+/-). */
const X_JITTER = 5;
/** Keeps a jittered particle clear of either shell edge. */
const X_MIN = 4;
const X_MAX = 96;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Plan one particle.
 *
 * Anchors to `anchor` (the sender's AVATAR, not their tile; a tile can run the
 * full height of the stage, which would leave nowhere to travel) when it's
 * mounted, so the reaction visibly comes off the person who sent it. Falls back
 * to a spread across `stage`: deliberately NOT across the whole shell, which
 * would drift particles over the sidebar.
 *
 * `jitter` and `spread` are both expected in [0, 1).
 */
export function planFloat(
  shell: Rect | null,
  anchor: Rect | null,
  stage: Rect | null,
  jitter: number,
  spread: number,
): FloatPlan {
  // Without the positioning context there's nothing to resolve against.
  if (!shell || shell.width <= 0 || shell.height <= 0) {
    return { x: 50, bottom: FALLBACK_BOTTOM, rise: MIN_RISE };
  }
  const shellBottom = shell.top + shell.height;

  let x: number;
  let bottom: number;
  if (anchor && anchor.width > 0) {
    // Off the top edge of the avatar, like a thought bubble off the head.
    x = ((anchor.left + anchor.width / 2 - shell.left) / shell.width) * 100;
    bottom = shellBottom - anchor.top;
  } else {
    const band = stage && stage.width > 0 ? stage : shell;
    const at = band.left + band.width * (SPREAD_MIN + spread * SPREAD_RANGE);
    x = ((at - shell.left) / shell.width) * 100;
    bottom = FALLBACK_BOTTOM;
  }

  // Jitter so repeat reactions from one person don't stack into one column.
  x = clamp(x + (jitter * 2 - 1) * X_JITTER, X_MIN, X_MAX);
  bottom = clamp(bottom, 0, shell.height);

  // Rise as far as the room above the spawn point allows, so the particle
  // crosses the stage instead of nudging upward and vanishing.
  const ceiling = shell.height - RISE_TOP_MARGIN;
  const rise = clamp(ceiling - bottom, MIN_RISE, MAX_RISE);
  // An anchor sitting high in the shell can't supply MIN_RISE of headroom. The
  // shell clips (overflow: hidden), so honouring the floor from that spawn point
  // launches the particle straight out of view: it reads as "appeared, sat
  // still, vanished". Drop the spawn point instead so the travel always fits.
  if (bottom + rise > ceiling) bottom = Math.max(0, ceiling - rise);

  return { x, bottom, rise };
}

/**
 * Glyphs for the soundboard-trigger particle: a note rising off the sender's
 * avatar, which is what attributes a clip to a person. Three of them purely so
 * repeat triggers from one person don't read as a stuck frame; they are not
 * meaningfully different symbols and nothing depends on which one lands.
 */
export const NOTE_GLYPHS = ['♪', '♫', '♬'] as const;

/** Rises off whoever pressed Stop: a plain text square, always red so it reads as a stop rather than a clip. */
export const STOP_GLYPH = '■';
export const STOP_COLOR = 'var(--red)';

/**
 * The icon a clip's note shows in place of a note glyph: the first owner in
 * `manifests` that gave the clip one. Callers order it, since anyone can fire anyone's clip.
 */
export function clipIcon(
  clipId: string,
  manifests: readonly (readonly { hash: string; icon?: SoundboardIconName }[] | undefined)[],
): SoundboardIconName | undefined {
  for (const clips of manifests) {
    const icon = clips?.find((c) => c.hash === clipId)?.icon;
    if (icon) return icon;
  }
  return undefined;
}

/** Pick one note glyph. `r` is expected in [0, 1): injected, like planFloat's, so a test can pin the result. */
export function pickNoteGlyph(r: number): string {
  const i = Math.floor(clamp(r, 0, 0.999999) * NOTE_GLYPHS.length);
  return NOTE_GLYPHS[i] ?? NOTE_GLYPHS[0];
}
