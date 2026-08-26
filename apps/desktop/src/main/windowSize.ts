// Shared by createWindow()'s initial-size branch and the compact-mode handlers
// so they can't drift. No Electron imports, so it stays unit-testable.
import type { WindowLayout, WindowRect } from '@chickadee/shared';

export const NORMAL_MIN_WIDTH = 760;
export const NORMAL_MIN_HEIGHT = 520;
export const COMPACT_WIDTH = 280;
export const COMPACT_MIN_WIDTH = 280;
export const COMPACT_MAX_WIDTH = COMPACT_WIDTH * 2; // 200% — matches the sidebar width scale cap.
export const COMPACT_MIN_HEIGHT = 360;
/**
 * Default full-view width (also the fallback when expanding from compact).
 *
 * DERIVED, not chosen: it is the width that makes the theater stage an exact
 * 16:9 box at DEFAULT_HEIGHT, so a screen share fills it with no bars. At 720:
 *
 *   720 − 36 (title bar) − 76 (.control-bar-dock)          = 608  .content-area
 *   608 − 24 (.presentation padding) − 12 (gap) − 124 (.filmstrip) = 448  .stage height
 *   448 × 16/9                                              = 796  .stage width
 *   280 (sidebar) + 24 (.presentation padding) + 796        = 1100
 *
 * Re-do this arithmetic if any of those five change. Side panels no longer eat
 * into it — they widen the window instead (see PANEL_GUTTER_PX below).
 */
export const DEFAULT_FULL_WIDTH = 1100;
export const DEFAULT_HEIGHT = 720;

// Side panels (room chat, soundboard). Opening one WIDENS the window rather
// than squeezing the room, in full view and in the compact dock alike.

/** Counted ONCE per panel: the gap facing the stage is already paid for by
 *  .grid/.presentation's own padding. Hand-synced with the panel margins in
 *  styles.css — CSS can't be imported here. */
export const PANEL_GUTTER_PX = 12;
/** Hand-synced with PANEL_MIN_WIDTH in lib/sidePanels.ts and `min-width` in CSS. */
export const PANEL_MIN_WIDTH = 210;
/** Hand-synced with PANEL_MAX_WIDTH in lib/sidePanels.ts and `max-width` in CSS. */
export const PANEL_MAX_WIDTH = 560;

/** Enough to host the settings panel above its 900px fullscreen breakpoint. The
 *  app stays in compact mode and snaps back to the dock width on close. */
export const OVERLAY_EXPAND_WIDTH = 960;

/**
 * n=0 -> {280, 560}   n=1 -> {514, 1144}   n=2 -> {736, 1716}
 *
 * Budgeted from each panel's OWN limits, so every panel can independently reach
 * its minimum. Deriving the floor from their DEFAULT width bottomed the dock out
 * while both were still above their minimum, at which point shrinking one could
 * only be paid for by growing the other — the coupling this layout exists to remove.
 */
export function compactWidthBounds(panelCount: number): { min: number; max: number } {
  const n = Math.max(0, Math.round(panelCount) || 0);
  if (n === 0) return { min: COMPACT_MIN_WIDTH, max: COMPACT_MAX_WIDTH };
  return {
    // The trailing gutter is the one the dock owes for its first panel's inner
    // edge — in full view the room's padding pays it, and the dock has no room.
    // See dockWidthFor() in lib/sidePanels.ts, which this must agree with.
    min: COMPACT_MIN_WIDTH + n * (PANEL_MIN_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
    max: COMPACT_MAX_WIDTH + n * (PANEL_MAX_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
  };
}

export function clampCompactWidth(px: number, panelCount = 0): number {
  const { min, max } = compactWidthBounds(panelCount);
  return Math.max(min, Math.min(max, Math.round(px)));
}

/** Budgeted from PANEL_MIN_WIDTH, not the panels' CURRENT widths: two panels at
 *  their 560px maximum would hand the user a ~1900px floor they could never drag
 *  back from. -> 760 / 992 / 1224 */
export function fullViewMinWidth(panelCount: number): number {
  const n = Math.max(0, Math.round(panelCount) || 0);
  return NORMAL_MIN_WIDTH + n * (PANEL_MIN_WIDTH + PANEL_GUTTER_PX);
}

/**
 * Delta-based, never "restore a remembered width": only the open/close delta may
 * move the window, since a user resize while a panel is open lands on the
 * elastic ROOM rather than the fixed-width panels.
 *
 * Growth can be refused (a work area narrower than the window wants, a window
 * already at the screen edge), so the returned `applied` is what ACTUALLY landed
 * — the caller reports that rather than assuming the request stuck.
 */
export function planPanelResize(
  current: WindowRect,
  workArea: WindowRect,
  deltaPx: number,
  minWidth: number,
): { bounds: WindowRect; applied: number } {
  const desired = current.width + deltaPx;
  const width = Math.round(Math.max(minWidth, Math.min(desired, workArea.width)));
  // Grow leftward rather than off the right edge of the work area — the window
  // is frameless, so a title bar pushed off-screen is unrecoverable.
  const maxX = workArea.x + Math.max(0, workArea.width - width);
  const x = Math.round(Math.max(workArea.x, Math.min(current.x, maxX)));
  return {
    bounds: { x, y: current.y, width, height: current.height },
    applied: width - current.width,
  };
}

// Restoring a persisted rect onto the CURRENT display arrangement. Callers pass
// plain rects, never Display objects, so this stays testable without Electron.

function overlapArea(a: WindowRect, b: WindowRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Most overlap wins; a rect overlapping nothing (its monitor was unplugged)
 *  falls back to the first entry, which the caller passes as the primary. */
export function pickWorkArea(saved: WindowRect, workAreas: WindowRect[]): WindowRect {
  let best = workAreas[0] as WindowRect;
  let bestOverlap = -1;
  for (const area of workAreas) {
    const o = overlapArea(saved, area);
    if (o > bestOverlap) {
      bestOverlap = o;
      best = area;
    }
  }
  return best;
}

/** FULL containment, not a "mostly visible" heuristic: the window is frameless,
 *  so the TitleBar is the only drag region and one pushed off-screen leaves no
 *  way back short of editing settings.json. */
export function clampBoundsToWorkArea(
  saved: WindowRect,
  area: WindowRect,
  minWidth: number,
  minHeight: number,
): WindowRect {
  const width = Math.round(Math.max(minWidth, Math.min(saved.width, area.width)));
  const height = Math.round(Math.max(minHeight, Math.min(saved.height, area.height)));
  // The minimums can still exceed a small work area; pin to its origin in that
  // case rather than letting the window drift off the top-left.
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  return {
    x: Math.round(Math.max(area.x, Math.min(saved.x, maxX))),
    y: Math.round(Math.max(area.y, Math.min(saved.y, maxY))),
    width,
    height,
  };
}

/** Only genuinely broken input is rejected (non-finite or non-positive
 *  dimensions, no displays); mispositioned or oversized rects are clamped, never
 *  discarded. Negative x/y is VALID — a monitor left of or above the primary has
 *  negative coordinates, so validity is "overlaps a work area", never
 *  "coordinates are positive". */
export function resolveStartupBounds(
  saved: WindowRect | null | undefined,
  workAreas: WindowRect[],
  compact: boolean,
): WindowRect | null {
  if (!saved || workAreas.length === 0) return null;
  const { x, y, width, height } = saved;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (width <= 0 || height <= 0) return null;
  return clampBoundsToWorkArea(
    saved,
    pickWorkArea(saved, workAreas),
    compact ? COMPACT_MIN_WIDTH : NORMAL_MIN_WIDTH,
    compact ? COMPACT_MIN_HEIGHT : NORMAL_MIN_HEIGHT,
  );
}

// Per-ARRANGEMENT layout memory: a laptop docked to an ultrawide and the same
// laptop standalone want different placements, and one shared rect makes them
// overwrite each other on every switch.

/** Entries are tiny; this only stops a lifetime of docks, projectors and resolution changes accumulating forever. */
export const MAX_WINDOW_LAYOUTS = 8;

export interface DisplayLayout {
  workArea: WindowRect;
  scaleFactor: number;
}

/**
 * Built from geometry rather than `Display.id`: ids churn across reboots and
 * driver updates (silently losing the memory), while geometry is exactly what
 * makes a remembered rect valid or not. Sorted, so Electron's arbitrary
 * `getAllDisplays()` order can't produce two keys for one arrangement. A
 * resolution or DPI change intentionally reads as a DIFFERENT arrangement.
 */
export function displaySignature(displays: DisplayLayout[]): string {
  return displays
    .map(
      (d) =>
        `${d.workArea.x},${d.workArea.y},${d.workArea.width}x${d.workArea.height}@${d.scaleFactor}`,
    )
    .sort()
    .join('|');
}

/** Bounds may be absent: the "nothing remembered yet" shape, which resolveStartupBounds turns into the centered default. */
export interface MaybeLayout {
  bounds: WindowRect | null;
  maximized: boolean;
}

/** Falls back to the most recent placement from ANY arrangement: restoring a
 *  stale-but-real rect and clamping it beats snapping to the centered default
 *  just because a monitor got plugged in. */
export function selectLayout(
  layouts: Record<string, WindowLayout> | null | undefined,
  key: string,
  fallback: MaybeLayout,
): MaybeLayout {
  const entry = layouts?.[key];
  return entry && typeof entry === 'object' ? entry : fallback;
}

/** Re-inserting the key moves it to the end, so eviction drops the arrangement
 *  untouched for longest — the same insertion-order LRU trick as
 *  `lib/soundboardPlayer.ts`'s decode cache. */
export function rememberLayout(
  layouts: Record<string, WindowLayout> | null | undefined,
  key: string,
  layout: WindowLayout,
  max = MAX_WINDOW_LAYOUTS,
): Record<string, WindowLayout> {
  const next: Record<string, WindowLayout> = {};
  for (const [k, v] of Object.entries(layouts ?? {})) {
    if (k !== key) next[k] = v;
  }
  next[key] = layout;
  const keys = Object.keys(next);
  for (const stale of keys.slice(0, Math.max(0, keys.length - max))) {
    delete next[stale];
  }
  return next;
}
