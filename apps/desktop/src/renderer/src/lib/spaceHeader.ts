/**
 * Single source of truth for the sidebar's Space header hero-strip dimensions —
 * shared by the banner crop tool's output size (SpaceSettingsModal) and the
 * space-switcher dropdown's position (SpaceSwitcher), so the two can't drift
 * out of sync with each other the way they did across a few rounds of manual
 * height tuning. CSS can't import this, so it stays a literal at TWO sites in
 * styles.css — update both alongside this file: `.sidebar__space-header`'s
 * `height`, and `.space-manage-grid-card__img`'s `height`, which paints a
 * switcher thumbnail at the size the header paints it so the tile is a crop of
 * the banner rather than a miniature of it.
 */
export const SIDEBAR_HEADER_HEIGHT_PX = 140;

/**
 * Reduced-height header strip used when no banner image is set or when the
 * "Hide space banner image" setting is on — a typographic-only title instead
 * of the full banner hero. Keep in sync with `.sidebar__space-header--minimal`'s
 * `height` in styles.css.
 */
export const SIDEBAR_HEADER_MINIMAL_HEIGHT_PX = 40;

/**
 * Sidebar's widest resizable width (base 280px * max 2.0x scale, see
 * useSidebarResize.ts). Also a literal in `.space-manage-grid-card__img`'s
 * `width`, for the same reason as the height above.
 */
export const SIDEBAR_MAX_WIDTH_PX = 560;
