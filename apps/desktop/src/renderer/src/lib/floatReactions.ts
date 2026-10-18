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
/** Keeps a particle clear of either shell edge. */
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
 * `jitter` (a point across the anchor's width) and `spread` are both expected in [0, 1).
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

  let at: number;
  let bottom: number;
  // Lowest spawn the fit rule below may drop to.
  let foot = 0;
  if (anchor && anchor.width > 0) {
    // Off the top edge of the avatar, like a thought bubble off the head; jittered
    // across its width so repeats don't stack into one column yet never leave it.
    at = anchor.left + anchor.width * jitter;
    bottom = shellBottom - anchor.top;
    foot = clamp(shellBottom - (anchor.top + anchor.height), 0, shell.height);
  } else {
    const band = stage && stage.width > 0 ? stage : shell;
    at = band.left + band.width * (SPREAD_MIN + spread * SPREAD_RANGE);
    bottom = FALLBACK_BOTTOM;
  }

  const x = clamp(((at - shell.left) / shell.width) * 100, X_MIN, X_MAX);
  bottom = clamp(bottom, 0, shell.height);

  // Rise as far as the room above the spawn point allows, so the particle
  // crosses the stage instead of nudging upward and vanishing.
  const ceiling = shell.height - RISE_TOP_MARGIN;
  let rise = clamp(ceiling - bottom, MIN_RISE, MAX_RISE);
  // An anchor sitting high in the shell can't supply MIN_RISE of headroom. The
  // shell clips (overflow: hidden), so honouring the floor from that spawn point
  // launches the particle straight out of view: it reads as "appeared, sat
  // still, vanished". Drop the spawn point so the travel fits, but never below
  // the anchor's foot: row tiles share one avatar column, so a deeper drop lands
  // on someone else. What still doesn't fit rises less, up to the shell's top.
  if (bottom + rise > ceiling) {
    bottom = Math.max(foot, ceiling - rise);
    rise = Math.min(rise, shell.height - bottom);
  }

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
