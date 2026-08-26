/**
 * Deliberately a plain linear scan — no index, no worker, no debounce. The
 * buffer is capped at MAX_MESSAGES short strings, so a keystroke costs at most
 * 400 `indexOf` calls. Don't add machinery here.
 */

export interface SearchableMessage {
  id: string;
  text: string;
  senderName: string;
}

/**
 * Matches message text OR sender name — searching "alice" should find what Alice
 * said. The query is a LITERAL substring, never a regex, so `.` and `(` from a
 * pasted URL neither throw nor silently match everything.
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

/**
 * The caller TOGGLES on this, so the guard must keep passing while focus sits in
 * the search input — otherwise the shortcut could open the bar but never close it.
 *
 * The listener lives on `window`, NOT the panel root: a React `onKeyDown` there
 * only fires for events bubbling out of a focused descendant, and that root is a
 * plain div with no tabIndex — so drag-selecting a message moves focus to <body>
 * and the shortcut silently dies. Selecting text is the whole point of this
 * panel, so panel-scoped capture broke itself.
 *
 * The guard is the mirror image: a text field OUTSIDE the panel keeps its own
 * Ctrl+F, while the chat composer does not block it.
 */
export function shouldToggleSearchShortcut(input: {
  key: string;
  /** Ctrl on Windows/Linux, Cmd on macOS. */
  ctrlOrMeta: boolean;
  /** Is the focused element an input/textarea/select/contenteditable? */
  activeIsTextEntry: boolean;
  /** Is the focused element inside the chat panel? */
  activeInPanel: boolean;
}): boolean {
  if (!input.ctrlOrMeta || input.key.toLowerCase() !== 'f') return false;
  if (input.activeIsTextEntry && !input.activeInPanel) return false;
  return true;
}
