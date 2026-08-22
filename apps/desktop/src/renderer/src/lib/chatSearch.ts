/**
 * Filtering the current room's log.
 *
 * Deliberately a plain linear substring scan with no index, no worker and no
 * debounce: the buffer is capped at MAX_MESSAGES (400) short strings, so a
 * keystroke costs at most 400 `indexOf` calls over ~500 chars each — far below
 * anything a user could perceive. Don't add machinery here.
 */

export interface SearchableMessage {
  id: string;
  text: string;
  senderName: string;
}

/**
 * Ids of messages matching `query`, in log order.
 *
 * Matches message text OR sender name — searching "alice" should find what
 * Alice said, which is how people actually look for a message. The query is
 * treated as a LITERAL substring, never a regex, so `.` and `(` from a pasted
 * URL don't blow up or silently match everything.
 */
export function matchChatMessages<T extends SearchableMessage>(
  messages: readonly T[],
  query: string,
  /** Resolves a message's current display name, since senders can be renamed. */
  resolveName?: (msg: T) => string,
): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: string[] = [];
  for (const msg of messages) {
    const name = resolveName ? resolveName(msg) : msg.senderName;
    if (msg.text.toLowerCase().includes(q) || name.toLowerCase().includes(q)) {
      hits.push(msg.id);
    }
  }
  return hits;
}

/**
 * Step through hits, wrapping at both ends. Returns the new index, or -1 when
 * there's nothing to step through.
 */
export function stepMatch(count: number, current: number, delta: 1 | -1): number {
  if (count <= 0) return -1;
  return (current + delta + count) % count;
}
