/**
 * Shell geometry in CSS pixels: the sidebar, gutters, bars and side-panel bounds.
 *
 * Shared because the renderer's layout and main's window sizing budget from the
 * same numbers. Sizes the CSS owns (title bar, bar, filmstrip) are named here for
 * the TS arithmetic that needs them, and `shellGeometry.css.test.ts` fails if a
 * CSS literal drifts from its constant. The layout module also publishes some of
 * these as CSS variables, whose literals in styles/*.css are pre-script fallbacks.
 */

/**
 * A panel's outer margin, counted ONCE per panel: the seam facing the room is
 * already paid for by .grid/.presentation's own padding.
 */
export const PANEL_GUTTER_PX = 8;

/** The room's floor, for both the divider drag and the flex layout. */
export const MIN_ROOM_WIDTH = 240;

/** Every side panel's floor: 240px at the default 14px chat text, the narrowest the chat's one layout holds, scaled with the text because larger text runs out of room sooner; the soundboard shares it so the panels match. */
export const PANEL_MIN_WIDTH_PER_TEXT_PX = 240 / 14;

// A sanity bound, not a layout need: in full view the room's floor stops a drag first.
export const PANEL_MAX_WIDTH = 960;

export const PANEL_DEFAULT_WIDTH = 280;

/** The minimum full-view window width; the height lives in main (windowSize.ts). */
export const NORMAL_MIN_WIDTH = 760;

/** The `window.open` name main allows: the stage's own window, which the renderer draws into. */
export const STAGE_WINDOW_NAME = 'chickadee-stage';

export const TITLE_BAR_HEIGHT = 44;
export const CONTROL_BAR_HEIGHT = 64;
export const BAR_BUTTON_SIZE = 48;
export const BAR_BUTTON_GAP = 4;

/**
 * The full sidebar at scale 1.0; `sidebarWidthScale` multiplies it up to SIDEBAR_MAX_SCALE.
 * 272 because the bar under it is 8 + 48 avatar + 4 + four 48px controls + three 4px gaps + 8,
 * an exact fit for mic, deafen, input mode and Leave.
 */
export const SIDEBAR_BASE_WIDTH = 272;
/** 448 - 16 (the banner card's 8px side insets) = 432 = 3 x 144. The plain dock's window cap is plainDockWidth of this. */
export const SIDEBAR_MAX_WIDTH = 448;
export const SIDEBAR_MAX_SCALE = SIDEBAR_MAX_WIDTH / SIDEBAR_BASE_WIDTH;

/** The mini rail: a 48px room row plus var(--s-2) either side, which the rail's CSS is built on. */
export const SIDEBAR_MINI_WIDTH = 64;

export function sidebarWidthFor(scale: number, rail: boolean): number {
  if (rail) return SIDEBAR_MINI_WIDTH;
  // Clamped here because an imported backup may carry any number.
  const s = Number.isFinite(scale) ? Math.max(1, Math.min(SIDEBAR_MAX_SCALE, scale)) : 1;
  return SIDEBAR_BASE_WIDTH * s;
}

/** The no-panel dock window: the sidebar card plus .app-body's padding. */
export function plainDockWidth(sidebarWidth: number): number {
  return sidebarWidth + 2 * PANEL_GUTTER_PX;
}

/** The exact inverse of plainDockWidth(sidebarWidthFor(scale, false)). */
export function dockSidebarScale(dockWidth: number): number {
  return Math.max(1, Math.min(SIDEBAR_MAX_SCALE, (dockWidth - plainDockWidth(0)) / SIDEBAR_BASE_WIDTH));
}

/** The widest full-view sidebar at `windowWidth`; the minimum window is the worst case at every size. */
export function sidebarCapFor(windowWidth: number): number {
  return Math.max(SIDEBAR_BASE_WIDTH, windowWidth - (NORMAL_MIN_WIDTH - SIDEBAR_BASE_WIDTH));
}

/** The in-room control bar with `squares` icon squares (the profile is one): squares and gaps inside the bar's two insets (styles/control-bar.css .control-bar). */
export function barWidthFor(squares: number): number {
  return squares * BAR_BUTTON_SIZE + (squares - 1) * BAR_BUTTON_GAP + 2 * PANEL_GUTTER_PX;
}

export type PanelId = 'chat' | 'soundboard';

export const PANEL_IDS: readonly PanelId[] = ['chat', 'soundboard'];

export const PANEL_LABEL: Record<PanelId, string> = { chat: 'Chat', soundboard: 'Soundboard' };

/** One column of the panel region; the stored layout keeps closed panels in place. */
export type PanelColumn =
  | { type: 'single'; panel: PanelId }
  | { type: 'split'; ratio: number; top: PanelId; bottom: PanelId }
  | { type: 'tabs'; active: PanelId; tabs: PanelId[] };

// Tabs, not side by side: two columns at the default window put the stage at its floor.
export const DEFAULT_PANEL_LAYOUT: PanelColumn[] = [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }];

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const DEFAULT_SPLIT_RATIO = 0.5;

export function clampSplitRatio(ratio: number): number {
  if (Number.isNaN(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

/**
 * An imported layout is untrusted: keep each well-formed column whose panels are
 * not already placed, then append any panel still missing, so every panel
 * appears exactly once.
 */
export function sanitizePanelLayout(value: unknown): PanelColumn[] {
  const placed = new Set<PanelId>();
  const fresh = (p: unknown): p is PanelId => PANEL_IDS.includes(p as PanelId) && !placed.has(p as PanelId);
  const out: PanelColumn[] = [];
  for (const col of Array.isArray(value) ? value : []) {
    if (typeof col !== 'object' || col === null) continue;
    const c = col as Record<string, unknown>;
    if (c.type === 'single' && fresh(c.panel)) {
      out.push({ type: 'single', panel: c.panel });
      placed.add(c.panel);
    } else if (c.type === 'split' && fresh(c.top) && fresh(c.bottom) && c.top !== c.bottom) {
      out.push({ type: 'split', ratio: clampSplitRatio(Number(c.ratio)), top: c.top, bottom: c.bottom });
      placed.add(c.top).add(c.bottom);
    } else if (c.type === 'tabs' && Array.isArray(c.tabs)) {
      const tabs = [...new Set(c.tabs)].filter(fresh);
      if (tabs.length < 2) continue;
      out.push({ type: 'tabs', active: tabs.includes(c.active as PanelId) ? (c.active as PanelId) : tabs[0], tabs });
      for (const t of tabs) placed.add(t);
    }
  }
  for (const p of PANEL_IDS) if (!placed.has(p)) out.push({ type: 'single', panel: p });
  return out;
}
