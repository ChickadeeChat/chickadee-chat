import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WHISPER_LOG_PREFIX, type ChatBody, type StoredChatMessage } from '@chickadee/shared';
import { MAX_MESSAGES, SPACE_CHAT_KEY, type ChatMessage } from '../lib/chatTypes';
import { mergeChatMessages, reviseMessage } from '../lib/chatMerge';
import { threadMembers, unreadPreviewedIn, whisperLogKey } from '../lib/whisper';

/** Coalescing window before dirty logs are handed to main. */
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
  ...(m.rev ? { rev: m.rev } : {}),
  ...(m.deleted ? { deleted: true as const } : {}),
  ...(m.roll ? { roll: m.roll } : {}),
});

export interface ChatLog {
  messages: ChatMessage[];
  /** Missed while this log was not on screen, plus every mention. */
  unread: number;
}

export interface WhisperThread {
  key: string;
  members: string[];
  messages: ChatMessage[];
  unread: number;
}

export const EMPTY_LOG: ChatLog = { messages: [], unread: 0 };

export type ChatLogs = ReturnType<typeof useChatLogs>;

interface UseChatLogsArgs {
  spaceId: string | null;
  roomId: string | null;
  enabled: boolean;
  persist: boolean;
  /** ANDed with `persist` for whisper threads alone. */
  persistWhispers: boolean;
}

export const isWhisperKey = (key: string): boolean => key.startsWith(WHISPER_LOG_PREFIX);

/**
 * Every log of the live Space in one record keyed by its SAVED key: the Space's
 * (`SPACE_CHAT_KEY`), the room's slug, and each whisper thread under
 * `whisperLogKey`. One persistence path serves them all: a key is written only
 * once its saved log is back, because a save REPLACES that key's log.
 */
export function useChatLogs({ spaceId, roomId, enabled, persist, persistWhispers }: UseChatLogsArgs) {
  const [logs, setLogs] = useState<Record<string, ChatLog>>({});

  const p = useRef({
    logs,
    persist,
    enabled,
    dirty: new Set<string>(),
    timer: null as ReturnType<typeof setTimeout> | null,
    loaded: { spaceId: null as string | null, keys: new Set<string>(), whispers: false },
  }).current;
  p.logs = logs;
  p.persist = persist;
  p.enabled = enabled;

  const isLoaded = (key: string): boolean => (isWhisperKey(key) ? p.loaded.whispers : p.loaded.keys.has(key));

  const flush = useCallback((): void => {
    if (p.timer !== null) clearTimeout(p.timer);
    p.timer = null;
    const { spaceId: space } = p.loaded;
    if (!p.persist || !p.enabled || !space) {
      p.dirty.clear();
      return;
    }
    for (const key of [...p.dirty]) {
      if (!isLoaded(key)) continue;
      window.chickadee?.chatHistory?.save(space, key, (p.logs[key]?.messages ?? []).map(toStored));
      p.dirty.delete(key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The first change opens a window and everything landing in it reaches main as
  // ONE save per key, since each save costs main a stringify of the whole store.
  const mark = useCallback(
    (key: string): void => {
      p.dirty.add(key);
      if (isLoaded(key)) p.timer ??= setTimeout(flush, SAVE_WINDOW_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flush],
  );

  const append = useCallback(
    (key: string, message: ChatMessage, countUnread: boolean): void => {
      setLogs((all) => {
        const log = all[key] ?? EMPTY_LOG;
        return { ...all, [key]: { messages: [...log.messages, message].slice(-MAX_MESSAGES), unread: log.unread + (countUnread ? 1 : 0) } };
      });
      mark(key);
    },
    [mark],
  );

  // The saved log or a server replay. The live copy wins a duplicate: it holds the
  // true arrival time and the object identity a memoized row is keyed on.
  const merge = useCallback(
    (key: string, incoming: ChatMessage[]): void => {
      setLogs((all) => {
        const log = all[key] ?? EMPTY_LOG;
        return { ...all, [key]: { ...log, messages: mergeChatMessages(log.messages, incoming) } };
      });
      mark(key);
    },
    [mark],
  );

  // An edit or delete of a held message. A delete of an unknown id leaves a tombstone, so a
  // saved log still loading cannot bring the line back; an edit of one is dropped.
  const revise = useCallback(
    (key: string, id: string, userId: string, body: ChatBody, selfName = '', names: readonly string[] = []): void => {
      setLogs((all) => {
        const log = all[key] ?? EMPTY_LOG;
        const held = log.messages.find((m) => m.id === id);
        if (!held) {
          if (!body.deleted) return all;
          const gone: ChatMessage = { id, userId, senderName: '', text: '', at: Date.now(), self: false, rev: body.rev!, deleted: true };
          return { ...all, [key]: { ...log, messages: mergeChatMessages(log.messages, [gone]) } };
        }
        const next = reviseMessage(held, userId, body, selfName, names);
        return next ? { ...all, [key]: { ...log, messages: log.messages.map((m) => (m === held ? next : m)) } } : all;
      });
      mark(key);
    },
    [mark],
  );

  // Reading a log reads the whispers previewed in it.
  const markRead = useCallback(
    (key: string): void =>
      setLogs((all) => {
        let next = all;
        for (const [k, log] of Object.entries(all)) {
          if (!log.unread) continue;
          if (k !== key && !(isWhisperKey(k) && unreadPreviewedIn(log.messages, log.unread, key))) continue;
          if (next === all) next = { ...all };
          next[k] = { ...log, unread: 0 };
        }
        return next;
      }),
    [],
  );

  const deleteMessage = useCallback(
    (id: string): boolean => {
      const keys = Object.keys(p.logs).filter((k) => p.logs[k]!.messages.some((m) => m.id === id));
      if (keys.length === 0) return false;
      setLogs((all) => {
        const out = { ...all };
        for (const k of keys) if (out[k]) out[k] = { ...out[k]!, messages: out[k]!.messages.filter((m) => m.id !== id) };
        return out;
      });
      keys.forEach(mark);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mark],
  );

  // A dropped thread saves as empty.
  const drop = useCallback(
    (key: string): void => {
      setLogs(({ [key]: _gone, ...rest }) => rest);
      mark(key);
    },
    [mark],
  );

  // Erasing the stored logs has to take the live copy with it: the panel is the
  // one place those messages are still visible, and a dirty mark kept would write them back.
  const clear = useCallback((key?: string | ((key: string) => boolean)): void => {
    if (key === undefined) {
      setLogs({});
      p.dirty.clear();
      return;
    }
    if (typeof key === 'function') {
      setLogs((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !key(k))));
      for (const k of [...p.dirty]) if (key(k)) p.dirty.delete(k);
      return;
    }
    setLogs((all) => (all[key] ? { ...all, [key]: EMPTY_LOG } : all));
    p.dirty.delete(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A saved scope has landed: merge it under the live logs, mark it loaded, and
  // queue the keys that held live messages, whose writes were held back (or
  // forgotten, with persistence off) until now.
  const land = (inScope: (key: string) => boolean, saved: Record<string, ChatMessage[]>, markLoaded: () => void): void => {
    const live = Object.keys(p.logs).filter((k) => inScope(k) && p.logs[k]!.messages.length > 0);
    setLogs((all) => {
      const out = { ...all };
      for (const [key, messages] of Object.entries(saved)) {
        if (messages.length === 0) continue;
        const log = all[key] ?? EMPTY_LOG;
        out[key] = { ...log, messages: mergeChatMessages(log.messages, messages) };
      }
      return out;
    });
    markLoaded();
    for (const key of live) p.dirty.add(key);
    if (p.dirty.size > 0) p.timer ??= setTimeout(flush, SAVE_WINDOW_MS);
  };

  // A Space, or the master switch, starts the record over. The cleanup runs
  // before the body and before the logs are replaced, so it writes the old Space's.
  useEffect(() => {
    setLogs({});
    p.loaded = { spaceId, keys: new Set(), whispers: false };
    return () => {
      flush();
      p.dirty.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, enabled]);

  // Not a dependency of the reset above: switching history on loads and merges, never wipes.
  useEffect(() => {
    p.loaded.keys.delete(SPACE_CHAT_KEY);
    if (!enabled || !persist || !spaceId) return;
    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.load(spaceId, SPACE_CHAT_KEY)
      .then((saved) => {
        if (!cancelled) land((k) => k === SPACE_CHAT_KEY, { [SPACE_CHAT_KEY]: saved }, () => p.loaded.keys.add(SPACE_CHAT_KEY));
      })
      .catch(() => {
        // Nothing is written over a log that could not be read.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, enabled, persist]);

  // Never loaded means never written, which is all whisper history off has to do here.
  useEffect(() => {
    p.loaded.whispers = false;
    if (!enabled || !persist || !persistWhispers || !spaceId) return;
    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.loadWhispers(spaceId)
      .then((saved) => {
        if (cancelled) return;
        const byKey = Object.fromEntries(Object.entries(saved).map(([thread, messages]) => [whisperLogKey(thread), messages]));
        land(isWhisperKey, byKey, () => (p.loaded.whispers = true));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, enabled, persist, persistWhispers]);

  useEffect(() => {
    if (roomId) p.loaded.keys.delete(roomId);
    if (!enabled || !persist || !spaceId || !roomId) return;
    let cancelled = false;
    void window.chickadee?.chatHistory
      ?.load(spaceId, roomId)
      .then((saved) => {
        if (!cancelled) land((k) => k === roomId, { [roomId]: saved }, () => p.loaded.keys.add(roomId));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, roomId, enabled, persist]);

  // Leaving writes the room at once, while the logs still hold it, then forgets it.
  useEffect(
    () => () => {
      if (!roomId) return;
      flush();
      setLogs(({ [roomId]: _gone, ...rest }) => rest);
      p.loaded.keys.delete(roomId);
      p.dirty.delete(roomId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roomId],
  );

  const threadCache = useRef(new WeakMap<ChatLog, WhisperThread>()).current;
  const lastThreads = useRef<WhisperThread[]>([]);
  const threads = useMemo(() => {
    const next = Object.entries(logs)
      .filter(([key]) => isWhisperKey(key))
      .map(([key, log]) => {
        let thread = threadCache.get(log);
        if (!thread) {
          const bare = key.slice(WHISPER_LOG_PREFIX.length);
          thread = { key: bare, members: threadMembers(bare), messages: log.messages.filter((m) => !m.deleted), unread: log.unread };
          threadCache.set(log, thread);
        }
        return thread;
      })
      .filter((t) => t.messages.length > 0)
      .sort((a, b) => b.messages.at(-1)!.at - a.messages.at(-1)!.at);
    const prev = lastThreads.current;
    lastThreads.current = next.length === prev.length && next.every((t, i) => t === prev[i]) ? prev : next;
    return lastThreads.current;
  }, [logs, threadCache]);

  return { logs, threads, append, merge, revise, markRead, deleteMessage, drop, clear };
}
