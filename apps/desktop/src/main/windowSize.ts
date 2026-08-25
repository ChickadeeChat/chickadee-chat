// Window sizing rules shared by createWindow()'s initial-size branch and the
// compact-mode IPC/resize handlers, so they can't drift apart. Pure math — no
// Electron imports — so the clamp is unit-testable.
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

// ---------------------------------------------------------------------------
// Side panels (room chat, soundboard). Opening one WIDENS the window rather
// than squeezing the room — in full view and in the compact dock alike.
// ---------------------------------------------------------------------------

/** Gutter each open side panel reserves beside its own width: the panel's outer
 *  margin. The gap facing the stage is already reserved by .grid/.presentation's
 *  own padding, so it is counted once per panel, not twice.
 *  Hand-synced with .chat-panel / .soundboard-panel margins and with
 *  `.app--compact-panels .content-area`'s padding+gap in styles.css — CSS can't
 *  be imported here. */
export const PANEL_GUTTER_PX = 12;
/** Narrowest a side panel may be squeezed to; the floor `fullViewMinWidth`
 *  budgets for. Hand-synced with PANEL_MIN_WIDTH in lib/sidePanels.ts and the
 *  `min-width` the panels carry in CSS. */
export const PANEL_MIN_WIDTH = 210;
/** Widest a single side panel may be. Hand-synced with PANEL_MAX_WIDTH in
 *  lib/sidePanels.ts and `max-width` in styles.css. */
export const PANEL_MAX_WIDTH = 560;

/** Width the docked window temporarily grows to while a sidebar modal (Settings,
 *  Create/Rename Room, Space Settings, Create/Join Space) is open — enough to host
 *  the settings panel above its 900px fullscreen breakpoint. The app stays in
 *  compact mode; the window snaps back to the dock width on close. */
export const OVERLAY_EXPAND_WIDTH = 960;

/**
 * Dock width bounds for a given number of open side panels.
 *   n=0 → {280, 560}   n=1 → {514, 1144}   n=2 → {736, 1716}
 *
 * Budgeted from each panel's OWN limits, so every panel can independently reach
 * its minimum. Deriving the floor from the panels' DEFAULT width instead (the
 * previous 584/876) bottomed the dock out while both panels were still well
 * above their own minimum — at which point shrinking one could only be paid for
 * by growing the other, which is exactly the coupling this layout exists to
 * remove.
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

/** Clamp a requested compact-dock width to the allowed range for however many
 *  side panels are open beside the sidebar. */
export function clampCompactWidth(px: number, panelCount = 0): number {
  const { min, max } = compactWidthBounds(panelCount);
  return Math.max(min, Math.min(max, Math.round(px)));
}

/** The full-view window minimum once side panels are open. Deliberately budgeted
 *  from PANEL_MIN_WIDTH rather than the panels' CURRENT widths: two panels at
 *  their 560px maximum would otherwise hand the user a ~1900px floor they can
 *  never drag back from. The panels shrink (CSS `min-width`) instead.
 *  → 760 / 992 / 1224 */
export function fullViewMinWidth(panelCount: number): number {
  const n = Math.max(0, Math.round(panelCount) || 0);
  return NORMAL_MIN_WIDTH + n * (PANEL_MIN_WIDTH + PANEL_GUTTER_PX);
}

/**
 * Plan the full-view grow/shrink when a side panel opens or closes.
 *
 * Delta-based, never "restore a remembered width": the user is free to resize
 * the window while a panel is open — and since the panels are the flex-grow
 * items, that resize lands on THEM, so their real width drifts from their
 * remembered width by design. Only the open/close delta may move the window.
 *
 * Growth can be refused (a work area narrower than the window wants, a window
 * already at the screen edge), so the returned `applied` is what ACTUALLY landed
 * on the window — the caller reports it rather than assuming the request stuck.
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

// ---------------------------------------------------------------------------
// Restoring a persisted window rect onto the CURRENT display arrangement.
//
// Callers pass plain rects (Electron's Display.workArea shape), never Display
// objects, so all of this stays testable without an Electron runtime.
// ---------------------------------------------------------------------------

/** Area of the intersection of two rects; 0 when they don't overlap. */
function overlapArea(a: WindowRect, b: WindowRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The work area a saved rect belongs to: most overlap wins; a rect overlapping
 *  nothing (its monitor was unplugged) falls back to the first entry, which the
 *  caller passes as the primary display. Ties keep the earlier entry. */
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

/** Fit a saved rect inside a work area: size clamped to min..workArea, then
 *  position clamped so the window sits FULLY inside it. Full containment (not
 *  a "mostly visible" heuristic) is deliberate — the window is frameless, so
 *  the TitleBar is the only drag region and a title bar pushed off-screen
 *  leaves no way to move the window back short of editing settings.json. */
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

/** The one entry point createWindow() uses: validate a persisted rect against
 *  the current displays and clamp it onto one, or return null to fall back to
 *  the default centered size.
 *
 *  Only genuinely broken input is rejected (non-finite or non-positive
 *  dimensions, no displays); merely mispositioned or oversized rects are
 *  clamped, never discarded, so nudging a monitor arrangement doesn't also
 *  lose the remembered size. NOTE: negative x/y is perfectly valid — a monitor
 *  arranged left of or above the primary has negative coordinates, so validity
 *  is "overlaps a work area", never "coordinates are positive". */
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

// ---------------------------------------------------------------------------
// Per-ARRANGEMENT layout memory: the same laptop docked to an ultrawide at the
// office and running standalone on the train wants a different placement at
// each, and one shared rect makes them overwrite each other every switch.
// ---------------------------------------------------------------------------

/** How many display arrangements to remember before evicting the least recently
 *  used. Entries are tiny; this only stops a lifetime of docks, projectors and
 *  resolution changes accumulating forever. */
export const MAX_WINDOW_LAYOUTS = 8;

/** The bits of an Electron `Display` the signature is built from. */
export interface DisplayLayout {
  workArea: WindowRect;
  scaleFactor: number;
}

/**
 * Fingerprint of a whole display arrangement — same monitors, same relative
 * positions, same DPI. Deliberately built from geometry rather than
 * `Display.id`: ids can churn across reboots and driver updates (silently
 * losing the memory), while geometry is exactly what makes a remembered rect
 * valid or not. Sorted, so Electron's arbitrary `getAllDisplays()` ordering
 * can't produce two keys for one arrangement. A resolution or scaling change
 * intentionally reads as a DIFFERENT arrangement — bounds chosen for 4K aren't
 * the ones you want at 1080p.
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

/** A layout whose bounds may be absent — the shape of the "nothing remembered
 *  yet" fallback, which `resolveStartupBounds` turns into the centered default. */
export interface MaybeLayout {
  bounds: WindowRect | null;
  maximized: boolean;
}

/** The layout to restore for this arrangement: its own remembered entry when
 *  there is one, else `fallback` (the most recent placement from any
 *  arrangement). Restoring a stale-but-real rect and clamping it onto the
 *  displays that are here beats snapping to the centered default just because
 *  a monitor got plugged in. */
export function selectLayout(
  layouts: Record<string, WindowLayout> | null | undefined,
  key: string,
  fallback: MaybeLayout,
): MaybeLayout {
  const entry = layouts?.[key];
  return entry && typeof entry === 'object' ? entry : fallback;
}

/** Record this arrangement's layout, keeping the map LRU-ordered and capped.
 *  Re-inserting the key moves it to the end, so eviction drops the arrangement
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
