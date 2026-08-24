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

/**
 * Whether a keydown is the chat-search shortcut and is addressed to this panel.
 *
 * The caller TOGGLES on it: opening when the bar is closed, closing when it's
 * open. That's why the guard has to keep passing while focus sits in the search
 * input itself — otherwise the shortcut could open the bar but never close it.
 *
 * The listener this backs lives on `window`, NOT on the chat panel root. A
 * React `onKeyDown` there only fires for events bubbling out of a focused
 * descendant, and that root is a plain div with no tabIndex — so clicking the
 * message log, or drag-selecting a message, moves focus to <body> and the
 * shortcut silently stops working until the panel is toggled off and on (which
 * remounts the composer and re-runs its autofocus). Selecting text is the whole
 * point of this panel, so panel-scoped capture broke itself.
 *
 * The guard is the mirror image: a text field OUTSIDE the panel (the settings
 * search, a rename box) keeps its own Ctrl+F, while the chat composer does not
 * block it — typing a message and reaching for search is the normal flow.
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
