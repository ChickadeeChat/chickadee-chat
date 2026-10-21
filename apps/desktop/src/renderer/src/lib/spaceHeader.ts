import { SIDEBAR_MAX_WIDTH } from '@chickadee/shared';

/**
 * Single source of truth for the sidebar's Space header hero-strip dimensions:
 * shared by the banner crop tool's output size (SpaceSettingsModal) and the
 * space-switcher dropdown's position (SpaceSwitcher), so the two can't drift
 * out of sync with each other the way they did across a few rounds of manual
 * height tuning. CSS can't import this, so it stays a literal at TWO sites in
 * styles/spaces.css; update both alongside this file: `.sidebar__space-header`'s
 * `height`, and `.space-manage-grid-card__img`'s `height`, which paints a
 * switcher thumbnail at the size the header paints it so the tile is a crop of
 * the banner rather than a miniature of it.
 */
export const SIDEBAR_HEADER_HEIGHT_PX = 144;

/**
 * Reduced-height header strip used when no banner image is set or when the
 * "Hide space banner image" setting is on: a typographic-only title instead
 * of the full banner hero. Keep in sync with `.sidebar__space-header--minimal`'s
 * `height` in styles/spaces.css.
 */
export const SIDEBAR_HEADER_MINIMAL_HEIGHT_PX = 40;

/**
 * The header at the sidebar's widest, less the card's 8px side insets. Also a
 * literal in `.space-manage-grid-card__img`'s `width` and
 * `.space-banner-preview`'s `max-width`, for the same reason as the height above.
 */
export const BANNER_WIDTH_PX = SIDEBAR_MAX_WIDTH - 2 * 8;

/**
 * The banner is authored for the header's widest state at its fixed height, so
 * object-fit:cover never has to guess an aspect ratio that doesn't match what
 * is actually rendered. Cropped at 2x pixel density for HiDPI displays.
 */
const BANNER_PIXEL_DENSITY = 2;
export const BANNER_OUTPUT_WIDTH = BANNER_WIDTH_PX * BANNER_PIXEL_DENSITY;
export const BANNER_OUTPUT_HEIGHT = SIDEBAR_HEADER_HEIGHT_PX * BANNER_PIXEL_DENSITY;
