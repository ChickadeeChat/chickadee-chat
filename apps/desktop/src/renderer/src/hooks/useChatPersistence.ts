import { useEffect, useRef, useState } from 'react';
import type { StoredChatMessage } from '@chickadee/shared';
import type { ChatMessage } from '../lib/chatTypes';

/** Coalescing window before a room's buffer is handed to main. */
export const SAVE_WINDOW_MS = 1500;

export const toStored = (m: ChatMessage): StoredChatMessage => ({
  id: m.id,
  userId: m.userId,
  senderName: m.senderName,
  text: m.text,
  at: m.at,
  self: m.self,
  ...(m.replyTo ? { replyTo: m.replyTo } : {}),
  ...(m.mentioned ? { mentioned: true } : {}),
  ...(m.image ? { image: m.image } : {}),
  ...(m.thread ? { thread: m.thread } : {}),
  ...(m.shownIn ? { shownIn: m.shownIn } : {}),
  ...(m.undelivered ? { undelivered: m.undelivered } : {}),
});

interface UseChatPersistenceArgs {
  spaceId: string | null;
  roomId: string | null;
  messages: ChatMessage[];
  enabled: boolean;
  /** Merges a room's saved log into the buffer, ahead of what arrived while it loaded. */
  restore: (messages: ChatMessage[]) => void;
}

/** The renderer keeps owning the capped buffer; main stores whatever it is handed, keeping the cap and the dedupe in ONE place. */
export function useChatPersistence({
  spaceId,
  roomId,
  messages,
  enabled,
  restore,
}: UseChatPersistenceArgs): void {
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const room = enabled && spaceId && roomId ? `${spaceId}\0${roomId}` : null;
  /**
   * The room whose saved log has reached the buffer. A save REPLACES a room's
   * log, so writing one before this would erase its history, for good if the
   * user left before the load came back.
   */
  const [loaded, setLoaded] = useState<string | null>(null);
  /** The room a pending save belongs to — a room switch has to flush the OLD room. */
  const pendingRef = useRef<{ spaceId: string; roomId: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = (): void => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    const target = pendingRef.current;
    pendingRef.current = null;
    if (!target || !enabledRef.current) return;
    window.chickadee?.chatHistory?.save(target.spaceId, target.roomId, messagesRef.current.map(toStored));
  };

  // Restore on room entry.
  useEffect(() => {
    setLoaded(null);
    if (!enabled || !spaceId || !roomId) return;

    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.load(spaceId, roomId)
      .then((restored) => {
        if (cancelled) return;
        if (restored.length > 0) restoreRef.current(restored);
        setLoaded(room);
      })
      .catch(() => {
        // A failed restore just means no scrollback — never block the room, and
        // never write over a log that could not be read.
      });

    return () => {
      cancelled = true;
    };
  }, [spaceId, roomId, enabled]);

  // The first change opens a window and everything landing in it reaches main as
  // ONE save, since each save costs main a stringify of the whole store.
  useEffect(() => {
    if (!enabled || !spaceId || !roomId || loaded !== room) return;
    pendingRef.current = { spaceId, roomId };
    timerRef.current ??= setTimeout(flush, SAVE_WINDOW_MS);
  }, [messages, spaceId, roomId, enabled, loaded]);

  // Leaving writes the room at once. This cleanup runs before the buffer is
  // replaced, so the refs still hold the room being left.
  useEffect(() => () => flush(), [room]);
}
