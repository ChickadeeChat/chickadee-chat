import { useCallback, useEffect, useState } from 'react';
import { MAX_MESSAGES, type ChatMessage } from '../lib/chatTypes';
import { mergeChatMessages } from '../lib/chatMerge';
import { useChatPersistence } from './useChatPersistence';

/** The Space channel's `roomId` for persistence; room ids are [a-z0-9-] slugs, so it cannot collide with one. */
export const SPACE_CHAT_KEY = '__space__';

interface UseChatLogArgs {
  spaceId: string | null;
  /** The saved-history key: a room id, or SPACE_CHAT_KEY. Null parks the log empty. */
  logKey: string | null;
  enabled: boolean;
  persist: boolean;
}

/**
 * One channel's log and its unread count, with its saved history. Emptied on a
 * change of Space, channel key or master switch: a log left in memory would come
 * back the moment chat is switched on again.
 */
export function useChatLog({ spaceId, logKey, enabled, persist }: UseChatLogArgs) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    setMessages([]);
    setUnread(0);
  }, [spaceId, logKey, enabled]);

  const append = useCallback((msg: ChatMessage) => setMessages((m) => [...m, msg].slice(-MAX_MESSAGES)), []);
  // The saved log or a server replay. The live copy wins a duplicate: it holds the
  // true arrival time and the object identity a memoized row is keyed on.
  const merge = useCallback((incoming: ChatMessage[]) => setMessages((live) => mergeChatMessages(live, incoming)), []);
  const deleteLocal = useCallback((id: string) => setMessages((m) => m.filter((msg) => msg.id !== id)), []);
  // Erasing the stored logs has to take the live buffer with it: the panel is
  // the one place those messages are still visible, and a badge counting
  // messages that no longer exist is worse than no badge.
  const clearView = useCallback(() => {
    setMessages([]);
    setUnread(0);
  }, []);

  useChatPersistence({ spaceId, roomId: logKey, messages, enabled: persist && enabled, restore: merge });

  return { messages, unread, setUnread, append, merge, deleteLocal, clearView };
}
