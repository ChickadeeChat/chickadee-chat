// Shared by createWindow()'s initial-size branch and the compact-mode handlers
// so they can't drift. No Electron imports, so it stays unit-testable.
import {
  CONTROL_BAR_HEIGHT,
  PANEL_GUTTER_PX,
  SIDEBAR_BASE_WIDTH,
  SIDEBAR_MAX_WIDTH,
  TITLE_BAR_HEIGHT,
  paintedTheme,
  plainDockWidth,
  sidebarWidthFor,
  type PaintedTheme,
  type PersistedSettings,
  type WindowLayout,
  type WindowRect,
} from '@chickadee/shared';

// What the frame paints before the renderer's first frame: theme.css's `--bg` per
// theme (windowSize.test.ts holds them equal), or the dark default flashes on launch.
export const WINDOW_BACKGROUND: Record<PaintedTheme, string> = {
  light: '#c5d1dc',
  dark: '#09141c',
  void: '#000000',
};

/** `systemDark` is `nativeTheme.shouldUseDarkColors`, the setting `prefers-color-scheme` reads too. */
export const windowBackground = (theme: PersistedSettings['theme'], systemDark: boolean): string =>
  WINDOW_BACKGROUND[paintedTheme(theme, systemDark)];

export const NORMAL_MIN_HEIGHT = 520;
export const COMPACT_WIDTH = plainDockWidth(SIDEBAR_BASE_WIDTH);
export const COMPACT_MIN_WIDTH = COMPACT_WIDTH;
export const COMPACT_MAX_WIDTH = plainDockWidth(SIDEBAR_MAX_WIDTH);
export const COMPACT_MIN_HEIGHT = 360;
export const DEFAULT_HEIGHT = 711;

const PRESENTATION_HEIGHT = DEFAULT_HEIGHT - TITLE_BAR_HEIGHT - PANEL_GUTTER_PX - CONTROL_BAR_HEIGHT - PANEL_GUTTER_PX;
// The room width where the width-limited 16:9 stage leaves the filmstrip a height whose
// 16:9 tile cap is exactly half the strip, so one tile fills the left half and two split it.
const SPLIT_ROOM_WIDTH = (2 / 3) * (((PRESENTATION_HEIGHT - PANEL_GUTTER_PX) * 16) / 9 + PANEL_GUTTER_PX / 2);
/** Default full-view width (also the fallback when expanding from compact). */
export const DEFAULT_FULL_WIDTH = Math.round(
  PANEL_GUTTER_PX + SIDEBAR_BASE_WIDTH + PANEL_GUTTER_PX + SPLIT_ROOM_WIDTH + PANEL_GUTTER_PX,
);

// Every size in this file is CSS px, the unit the layout is designed in. The OS
// window is sized in window px, and UI Scale is a zoom factor between the two:
// unconverted, the 760px minimum at 150% is a 507px layout, too narrow for the
// room beside the sidebar. So main converts at the window boundary, never earlier.

export function toWindowPx(cssPx: number, scale: number): number {
  return Math.round(cssPx * (Number.isFinite(scale) && scale > 0 ? scale : 1));
}

/** Capped at the work area: a screen too small for the scaled size gets a
 *  cramped layout rather than a window larger than itself. */
export function fitWindowSize(
  cssWidth: number,
  cssHeight: number,
  scale: number,
  workArea: WindowRect,
): { width: number; height: number } {
  return {
    width: Math.min(toWindowPx(cssWidth, scale), workArea.width),
    height: Math.min(toWindowPx(cssHeight, scale), workArea.height),
  };
}

/** The dock with no side panel docked; with one, the renderer sends the range (`computeDockBounds`). */
export function clampCompactWidth(px: number): number {
  return Math.max(COMPACT_MIN_WIDTH, Math.min(COMPACT_MAX_WIDTH, Math.round(px)));
}

/** The plain dock's window for a sidebar scale. */
export function compactWidthFor(sidebarScale: number): number {
  return clampCompactWidth(plainDockWidth(sidebarWidthFor(sidebarScale, false)));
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

/** The x that keeps the sidebar's screen edge fixed while the window goes from `oldWidth` to `newWidth`. */
export function anchoredX(x: number, oldWidth: number, newWidth: number, side: 'left' | 'right'): number {
  return side === 'right' ? x + oldWidth - newWidth : x;
}

/** Only genuinely broken input is rejected (non-finite or non-positive
 *  dimensions, no displays); mispositioned or oversized rects are clamped, never
 *  discarded. Negative x/y is VALID: a monitor left of or above the primary has
 *  negative coordinates, so validity is "overlaps a work area", never
 *  "coordinates are positive". */
export function resolveStartupBounds(
  saved: WindowRect | null | undefined,
  workAreas: WindowRect[],
  [minWidth, minHeight]: readonly [number, number],
  scale: number,
): WindowRect | null {
  if (!saved || workAreas.length === 0) return null;
  const { x, y, width, height } = saved;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (width <= 0 || height <= 0) return null;
  const area = pickWorkArea(saved, workAreas);
  const min = fitWindowSize(minWidth, minHeight, scale, area);
  return clampBoundsToWorkArea(saved, area, min.width, min.height);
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
 *  untouched for longest: the same insertion-order LRU trick as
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
