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
 * `--room-min-width` (written once by the renderer's layout module), so its literals are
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
 * panels gets in the smallest full view (760 window - 280 locked sidebar -
 * MIN_ROOM_WIDTH - two gutters, halved), so no full-view layout ever has to go
 * below it. A drag minimum above what full view can honour is how the dock and
 * full view ended up with two different floors.
 */
export const PANEL_MIN_WIDTH = 112;

// A sanity bound, not a layout need: in full view the room's floor stops a drag first.
export const PANEL_MAX_WIDTH = 960;
