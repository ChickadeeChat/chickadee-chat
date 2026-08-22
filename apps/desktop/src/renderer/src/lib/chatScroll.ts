/**
 * Scroll decisions for the chat log — pure, so the "should this jump to the
 * bottom?" rule is testable without a DOM.
 *
 * The panel used to call `endRef.scrollIntoView({behavior:'smooth'})` on EVERY
 * message change, unconditionally. That did three bad things: it yanked you out
 * of history while reading, it cancelled an in-progress drag-selection, and
 * (because `scrollIntoView` walks ancestors) it could scroll the shell itself.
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
  /** Was the viewport at the bottom before this batch landed? */
  wasAtBottom: boolean;
  /** Is there a live, non-collapsed text selection inside the log? */
  hasSelection: boolean;
  /** How many messages were just appended. */
  appended: number;
  /** True when the local user sent the newest message. */
  isSelfMessage: boolean;
}

export interface ScrollDecision {
  /** Jump the viewport to the bottom. */
  scroll: boolean;
  /** How much to add to the "N new messages" counter behind the jump pill. */
  unreadDelta: number;
}

/**
 * Decide what to do when messages are appended.
 *
 * Three rules, in order:
 * 1. The local user's own message always scrolls — you just pressed Enter, so
 *    you want to see it, even if you were reading history or had text selected.
 * 2. Otherwise, only stick if you were already at the bottom AND aren't
 *    mid-selection. Scrolling out from under a drag-selection destroys it, which
 *    is the whole reason selection didn't work in this panel before.
 * 3. Anything not scrolled to counts toward the jump pill instead.
 *
 * The scroll itself is deliberately instant, never smooth: a smooth scroll
 * animates for ~300ms, and in a burst each new message restarts it so it never
 * settles. Every mainstream chat client snaps for the same reason.
 */
export function decideScroll(input: ScrollDecisionInput): ScrollDecision {
  if (input.appended <= 0) return { scroll: false, unreadDelta: 0 };
  if (input.isSelfMessage) return { scroll: true, unreadDelta: 0 };
  if (input.wasAtBottom && !input.hasSelection) return { scroll: true, unreadDelta: 0 };
  return { scroll: false, unreadDelta: input.appended };
}
