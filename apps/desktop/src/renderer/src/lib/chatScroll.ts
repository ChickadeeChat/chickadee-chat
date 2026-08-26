/**
 * Pure, so the "should this jump to the bottom?" rule is testable without a DOM.
 *
 * An unconditional `scrollIntoView` on every message change did three bad
 * things: yanked you out of history while reading, cancelled an in-progress
 * drag-selection, and — since it walks ancestors — could scroll the shell itself.
 */

/**
 * How close to the bottom still counts as "at the bottom". Generous enough to
 * survive sub-pixel rounding and a row that grows by a line after layout.
 */
export const STICK_THRESHOLD_PX = 48;

export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/**
 * Whether the viewport is pinned to the bottom of the log.
 *
 * A zero `clientHeight` (panel collapsed, or measured before layout) counts as
 * at-bottom: otherwise a panel that has never been laid out starts life
 * "scrolled up" and never sticks to new messages.
 */
export function isAtBottom(m: ScrollMetrics, threshold: number = STICK_THRESHOLD_PX): boolean {
  if (m.clientHeight <= 0) return true;
  return m.scrollHeight - m.scrollTop - m.clientHeight <= threshold;
}

export interface ScrollDecisionInput {
  wasAtBottom: boolean;
  hasSelection: boolean;
  appended: number;
  isSelfMessage: boolean;
}

export interface ScrollDecision {
  scroll: boolean;
  /** How much to add to the "N new messages" counter behind the jump pill. */
  unreadDelta: number;
}

/**
 * Three rules, in order:
 * 1. Your OWN message always scrolls — you just pressed Enter.
 * 2. Otherwise stick only if already at the bottom AND not mid-selection.
 *    Scrolling out from under a drag-selection destroys it, which is why
 *    selection never worked in this panel before.
 * 3. Anything not scrolled to counts toward the jump pill.
 *
 * The scroll is INSTANT, never smooth: a smooth scroll animates ~300ms and each
 * new message in a burst restarts it, so it never settles.
 */
export function decideScroll(input: ScrollDecisionInput): ScrollDecision {
  if (input.appended <= 0) return { scroll: false, unreadDelta: 0 };
  if (input.isSelfMessage) return { scroll: true, unreadDelta: 0 };
  if (input.wasAtBottom && !input.hasSelection) return { scroll: true, unreadDelta: 0 };
  return { scroll: false, unreadDelta: input.appended };
}
