/**
 * Grapheme splitting, re-exported from `@chickadee/shared`.
 *
 * The implementation moved to shared when the custom-status sanitizer needed
 * the same segmentation server-side: the signaling server clamps a status by
 * grapheme, and two copies of "what counts as one character" that could drift
 * would be exactly the wrong thing to own twice. Consumers here are unchanged.
 */
export { graphemes } from '@chickadee/shared';
