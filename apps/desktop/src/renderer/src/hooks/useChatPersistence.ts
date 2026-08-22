import { useEffect, useRef } from 'react';
import type { ChatMessage } from '../lib/chatTypes';

/** Coalescing window before a room's buffer is handed to main. */
const SAVE_DEBOUNCE_MS = 1500;

interface UseChatPersistenceArgs {
  spaceId: string | null;
  roomId: string | null;
  messages: ChatMessage[];
  enabled: boolean;
  /** Replaces the in-memory buffer with a restored log. */
  hydrate: (messages: ChatMessage[]) => void;
}

/**
 * Loads a room's saved log on entry and writes it back on a debounce.
 *
 * The renderer keeps owning the capped buffer; main just stores whatever it's
 * handed, which keeps the cap and the dedupe in exactly one place.
 */
export function useChatPersistence({
  spaceId,
  roomId,
  messages,
  enabled,
  hydrate,
}: UseChatPersistenceArgs): void {
  const hydrateRef = useRef(hydrate);
  hydrateRef.current = hydrate;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  /**
   * Bumped on every room change. An in-flight load resolving after the user has
   * already moved on must not dump the old room's history into the new one.
   */
  const generationRef = useRef(0);
  /** The room a pending save belongs to — a room switch has to flush the OLD room. */
  const pendingRef = useRef<{ spaceId: string; roomId: string } | null>(null);

  const flush = (): void => {
    const target = pendingRef.current;
    if (!target || !enabledRef.current) return;
    pendingRef.current = null;
    window.chickadee?.chatHistory?.save(
      target.spaceId,
      target.roomId,
      messagesRef.current.map((m) => ({
        id: m.id,
        userId: m.userId,
        senderName: m.senderName,
        text: m.text,
        at: m.at,
        self: m.self,
        ...(m.replyTo ? { replyTo: m.replyTo } : {}),
        ...(m.mentioned ? { mentioned: true } : {}),
      })),
    );
  };

  // Restore on room entry.
  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    if (!enabled || !spaceId || !roomId) return;

    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.load(spaceId, roomId)
      .then((restored) => {
        // Two guards, because either can fire alone: `cancelled` covers a normal
        // unmount, the generation check covers a load that resolves after the
        // user already switched rooms again.
        if (cancelled || generation !== generationRef.current) return;
        if (restored.length > 0) hydrateRef.current(restored);
      })
      .catch(() => {
        // A failed restore just means no scrollback — never block the room.
      });

    return () => {
      cancelled = true;
    };
  }, [spaceId, roomId, enabled]);

  // Save on a debounce, and flush immediately when leaving the room.
  useEffect(() => {
    if (!enabled || !spaceId || !roomId) return;
    pendingRef.current = { spaceId, roomId };
    const timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      // The cleanup runs on a room change too, so the room being LEFT is written
      // before its buffer is replaced. `pendingRef` still names the old room here.
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, spaceId, roomId, enabled]);
}
