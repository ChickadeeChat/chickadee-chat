/**
 * Side-panel width bounds (room chat, soundboard), in CSS pixels.
 *
 * Shared because BOTH processes budget from them and must agree: the renderer
 * clamps a divider drag, and main sizes the window and the compact dock from the
 * same floor. They lived in main/windowSize.ts and renderer/lib/sidePanels.ts as
 * two hand-synced copies, each carrying a comment saying so — exactly the drift
 * a shared constant removes.
 *
 * styles.css reads them at runtime as `--panel-min-width` / `--panel-max-width`
 * (written once by usePanelLayout), so its literals are fallbacks for the
 * pre-script frame rather than a third copy to keep in step.
 */

/**
 * A panel's outer margin, counted ONCE per panel: the seam facing the room is
 * already paid for by .grid/.presentation's own padding.
 */
export const PANEL_GUTTER_PX = 12;

/** Narrowest a panel may be dragged to; also what main budgets its window and dock minimums from. */
export const PANEL_MIN_WIDTH = 210;

export const PANEL_MAX_WIDTH = 560;
