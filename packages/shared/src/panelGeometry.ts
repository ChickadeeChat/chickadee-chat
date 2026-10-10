/**
 * Side-panel width bounds (room chat, soundboard), in CSS pixels.
 *
 * Shared because BOTH processes budget from them and must agree: the renderer
 * clamps a divider drag, and main sizes the compact dock from the same bounds.
 * They lived in main/windowSize.ts and renderer/lib/sidePanels.ts as two
 * hand-synced copies, each carrying a comment saying so — exactly the drift a
 * shared constant removes.
 *
 * styles.css reads them at runtime as `--panel-min-width` / `--panel-max-width` /
 * `--room-min-width` (written by the renderer's layout module; the room floor is republished
 * as the sidebar changes), so its literals are
 * fallbacks for the pre-script frame rather than another copy to keep in step.
 */

/**
 * A panel's outer margin, counted ONCE per panel: the seam facing the room is
 * already paid for by .grid/.presentation's own padding.
 */
export const PANEL_GUTTER_PX = 8;

/** The room's floor, for both the divider drag and the flex layout. */
export const MIN_ROOM_WIDTH = 240;

/**
 * The ONE absolute panel minimum: the divider drag, the compact dock's floor and
 * the CSS min-width in both modes. Derived, not chosen: it is what each of two
 * panels gets in the smallest full view (760 window - 272 sidebar - MIN_ROOM_WIDTH
 * - two gutters = 232, halved = 116; 112 keeps the 4px/8px grid), so no full-view
 * layout ever has to go below it. A drag minimum above what full view can honour is how the dock and
 * full view ended up with two different floors.
 */
export const PANEL_MIN_WIDTH = 112;

// A sanity bound, not a layout need: in full view the room's floor stops a drag first.
export const PANEL_MAX_WIDTH = 960;

export type PanelId = 'chat' | 'soundboard';

export const PANEL_IDS: readonly PanelId[] = ['chat', 'soundboard'];

/** One column of the panel region; the stored layout keeps closed panels in place. */
export type PanelColumn =
  | { type: 'single'; panel: PanelId }
  | { type: 'split'; ratio: number; top: PanelId; bottom: PanelId }
  | { type: 'tabs'; active: PanelId; tabs: PanelId[] };

export const DEFAULT_PANEL_LAYOUT: PanelColumn[] = [
  { type: 'single', panel: 'chat' },
  { type: 'single', panel: 'soundboard' },
];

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
