/**
 * Message grouping + timestamp formatting — the density model.
 *
 * A run of messages from one sender collapses into a single header (avatar +
 * name + clock) with bare text lines under it. That, not the absence of avatars,
 * is what makes the panel read lighter than Discord: the repeated per-message
 * chrome is the cost, not the avatar itself.
 *
 * Pure so the rules are testable without rendering.
 */
import { CHAT_GROUP_GAP_MS } from './chatTypes';

/** The minimum a message must carry for a grouping decision. */
export interface GroupingInput {
  userId: string;
  at: number;
  /** A reply always starts its own group so its chip has a header to sit under. */
  replyTo?: string;
}

export interface GroupingDecision {
  /** Render the full header (avatar + name + clock) for this message. */
  startsGroup: boolean;
  /** Timestamp to render a day separator for, or null. */
  daySeparator: number | null;
}

function sameLocalDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

/**
 * Decide how one message renders relative to the one before it.
 *
 * A group breaks on: no predecessor, a different sender, a gap wider than
 * `CHAT_GROUP_GAP_MS`, a local-day boundary, or this message being a reply.
 *
 * A backwards jump in `at` (clocks are per-receiver, and a persisted log can be
 * replayed alongside live messages) deliberately does NOT emit a separator or
 * break the group — it would render a spurious "Yesterday" mid-conversation.
 */
export function decideGrouping(
  prev: GroupingInput | null,
  cur: GroupingInput,
): GroupingDecision {
  if (!prev) return { startsGroup: true, daySeparator: cur.at };

  const wentBackwards = cur.at < prev.at;
  const daySeparator = !wentBackwards && !sameLocalDay(prev.at, cur.at) ? cur.at : null;

  const startsGroup =
    daySeparator !== null ||
    cur.userId !== prev.userId ||
    cur.replyTo !== undefined ||
    (!wentBackwards && cur.at - prev.at > CHAT_GROUP_GAP_MS);

  return { startsGroup, daySeparator };
}

/** `Today` / `Yesterday` / a locale date for the day-separator row. */
export function formatDaySeparator(at: number, now: number): string {
  if (sameLocalDay(at, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameLocalDay(at, yesterday.getTime())) return 'Yesterday';
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

/** `14:32` — the compact clock on a group header. */
export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Full date + time, for the `title` tooltip on a clock. */
export function formatFullTimestamp(at: number): string {
  return new Date(at).toLocaleString();
}
