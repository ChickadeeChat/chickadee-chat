import { useCallback, useEffect, useRef, useState } from 'react';
import { decideScroll, isAtBottom } from '../lib/chatScroll';

export interface ChatScroll {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  /** Messages that arrived while scrolled up — drives the jump-to-latest pill. */
  unread: number;
  showJump: boolean;
  jumpToLatest: () => void;
  /** Re-pin after content grows (an image painting), but only if already stuck to the bottom. */
  keepPinned: () => void;
}

/**
 * Owns the chat log's scroll position: sticks to the bottom only when the user
 * is already there, counts what arrives while they're reading history, and never
 * scrolls out from under a drag-selection.
 *
 * `wasAtBottom` lives in a ref, not state: the scroll handler fires continuously
 * during a drag and must not re-render the message list to record a position.
 */
export function useChatScroll(
  /** Message ids, oldest first. Ids (not a count) because the buffer is capped: at
   *  the cap an append slices off the front, so the length never changes. */
  messageIds: readonly string[],
  newestIsSelf: boolean,
  /** Resets the counter and re-pins — pass the room id. */
  resetKey: string | null,
): ChatScroll {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  /** The log's size as the ResizeObserver last saw it. */
  const boxRef = useRef({ width: 0, height: 0 });
  const lastIdRef = useRef<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [showJump, setShowJump] = useState(false);

  const measure = useCallback((): boolean => {
    const el = scrollRef.current;
    if (!el) return true;
    return isAtBottom({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
  }, []);

  const pin = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
  }, []);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    // In a fast drag a clamp's scroll event is measured at the NEXT width, before the
    // observer below has run, and would unpin a log that was at the bottom; it decides.
    if (el && (el.clientWidth !== boxRef.current.width || el.clientHeight !== boxRef.current.height)) return;
    const bottom = measure();
    atBottomRef.current = bottom;
    if (bottom) {
      setUnread(0);
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, [measure]);

  const jumpToLatest = useCallback(() => {
    pin();
    setUnread(0);
    setShowJump(false);
  }, [pin]);

  const keepPinned = useCallback(() => {
    if (atBottomRef.current) pin();
  }, [pin]);

  /**
   * Is there a live selection inside the log? Scrolling would collapse it, and
   * "select text in chat" is exactly what this whole pass is for.
   */
  const hasSelectionInLog = useCallback((): boolean => {
    const el = scrollRef.current;
    if (!el) return false;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    return el.contains(range.commonAncestorContainer);
  }, []);

  // Any box change buries the newest lines under an unmoved scrollTop: the composer's
  // dock or field shortening it, or a narrower panel rewrapping every line at the same
  // height. Pinned stays pinned, whatever resized it.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      boxRef.current = { width: el.clientWidth, height: el.clientHeight };
      if (atBottomRef.current) pin();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [pin]);

  // Reset when the room changes: a fresh log always starts pinned.
  useEffect(() => {
    lastIdRef.current = null;
    atBottomRef.current = true;
    setUnread(0);
    setShowJump(false);
  }, [resetKey]);

  const newestId = messageIds.length > 0 ? messageIds[messageIds.length - 1]! : null;

  useEffect(() => {
    const prevId = lastIdRef.current;
    lastIdRef.current = newestId;
    // An emptied log (room cleared from Settings) has nothing to jump to, so the
    // pill has to go with it — no scroll event follows to retire it.
    if (newestId === null) {
      setUnread(0);
      setShowJump(false);
      return;
    }
    if (newestId === prevId) return;

    // How many landed since we last looked. Scanning back from the end finds the
    // previous newest at the second-to-last slot in the common case; a miss
    // (first render, room switch, or the cap aged it out) counts the whole
    // buffer, which is right — none of it has been seen.
    let appended = messageIds.length;
    if (prevId !== null) {
      for (let i = messageIds.length - 2; i >= 0; i -= 1) {
        if (messageIds[i] === prevId) {
          appended = messageIds.length - 1 - i;
          break;
        }
      }
    }

    const { scroll, unreadDelta } = decideScroll({
      wasAtBottom: atBottomRef.current,
      hasSelection: hasSelectionInLog(),
      appended,
      isSelfMessage: newestIsSelf,
    });

    if (scroll) pin();
    if (unreadDelta > 0) {
      setUnread((n) => n + unreadDelta);
      setShowJump(true);
    }
    // Keyed on the newest id alone: `newestIsSelf` and the ids array are read
    // alongside it, and a re-render that only changes their identity must not
    // re-run this and double-count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestId, hasSelectionInLog, pin]);

  return { scrollRef, onScroll, unread, showJump, jumpToLatest, keepPinned };
}
