import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WHISPER_LOG_PREFIX, type ChatBody, type StoredChatMessage } from '@chickadee/shared';
import { SPACE_CHAT_KEY, type ChatMessage } from '../lib/chatTypes';
import { arrive, EMPTY_LOG, enterSeen, forget, isWhisperKey, leaveSeen, mergeLog, readLog, reviseLog, type ChatLog } from '../lib/chatLog';
import { movedAway, spaceMovedFrom } from '../lib/spaceMove';
import { readSpace } from '../lib/spaceRecord';
import { threadMembers, whisperLogKey } from '../lib/whisper';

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
  ...(m.image ? { image: m.image } : {}),
  ...(m.thread ? { thread: m.thread } : {}),
  ...(m.shownIn ? { shownIn: m.shownIn } : {}),
  ...(m.undelivered ? { undelivered: m.undelivered } : {}),
  ...(m.rev ? { rev: m.rev } : {}),
  ...(m.deleted ? { deleted: true as const } : {}),
  ...(m.roll ? { roll: m.roll } : {}),
});

/** Revisions of unheld ids queued per key while its saved log loads; a cap, since any member can send them. */
const MAX_PENDING_REVISIONS = 64;

type PendingRevision = { id: string; userId: string; body: ChatBody };

/** A saved log as main returns it. */
type SavedLog = { messages: ChatMessage[]; seenAt?: number };

export interface WhisperThread {
  key: string;
  members: string[];
  messages: ChatMessage[];
  unread: number;
}

export type ChatLogs = ReturnType<typeof useChatLogs>;

interface UseChatLogsArgs {
  spaceId: string | null;
  roomId: string | null;
  enabled: boolean;
  persist: boolean;
  /** ANDed with `persist` for whisper threads alone. */
  persistWhispers: boolean;
}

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
    persistWhispers,
    enabled,
    pending: new Map<string, PendingRevision[]>(),
    dirty: new Set<string>(),
    /** The log on screen, so a cleanup can stamp it before the logs are replaced. */
    seenKey: null as string | null,
    timer: null as ReturnType<typeof setTimeout> | null,
    loaded: { spaceId: null as string | null, keys: new Set<string>(), whispers: false },
  }).current;
  p.logs = logs;
  p.persist = persist;
  p.persistWhispers = persistWhispers;
  p.enabled = enabled;

  const isLoaded = (key: string): boolean => (isWhisperKey(key) ? p.loaded.whispers : p.loaded.keys.has(key));

  // A revision of a line held only on disk would be dropped before that log lands; it is applied by `land` instead.
  // Applying it now too is harmless: a second copy of one revision fails the rev check.
  const holdBack = (key: string, revision: PendingRevision): void => {
    if (isLoaded(key) || !p.enabled || !p.persist || !p.loaded.spaceId || (isWhisperKey(key) && !p.persistWhispers)) return;
    if (p.logs[key]?.messages.some((m) => m.id === revision.id)) return;
    const list = p.pending.get(key) ?? [];
    if (list.push(revision) > MAX_PENDING_REVISIONS) list.shift();
    p.pending.set(key, list);
  };

  const flush = useCallback((): void => {
    if (p.timer !== null) clearTimeout(p.timer);
    p.timer = null;
    const { spaceId: space } = p.loaded;
    // Removing the active Space flushes its dirty lines from the cleanup after deleteSpace already cleared its saved logs: they would be written back.
    if (!p.persist || !p.enabled || !space || (!readSpace(space) && !movedAway(space))) {
      p.dirty.clear();
      return;
    }
    for (const key of [...p.dirty]) {
      if (!isLoaded(key)) continue;
      window.chickadee?.chatHistory?.save(space, key, (p.logs[key]?.messages ?? []).map(toStored), p.logs[key]?.seenAt);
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
      const now = Date.now();
      setLogs((all) => arrive(all, key, message, countUnread, now));
      mark(key);
    },
    [mark],
  );

  // A server replay; the saved log lands through `land`. The live copy wins a duplicate: it holds the
  // true arrival time and the object identity a memoized row is keyed on.
  const merge = useCallback(
    (key: string, incoming: ChatMessage[], full: boolean): void => {
      // A replay into the log on screen lands after its enter snapshot, and is what a join's new lines arrive by.
      const unseen = key !== p.seenKey;
      for (const m of incoming) if (m.deleted) holdBack(key, { id: m.id, userId: m.userId, body: { text: '', rev: m.rev, deleted: true } });
      setLogs((all) => {
        const out = mergeLog(all, key, incoming, { unseen, full });
        return unseen ? out : enterSeen(out, key);
      });
      mark(key);
    },
    [mark],
  );

  const enter = useCallback((key: string): void => {
    p.seenKey = key;
    setLogs((all) => enterSeen(all, key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leave = useCallback(
    (key: string): void => {
      if (p.seenKey === key) p.seenKey = null;
      if (!p.logs[key]) return;
      const now = Date.now();
      setLogs((all) => leaveSeen(all, key, now));
      mark(key);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mark],
  );

  // A cleanup runs before the logs are replaced, so the stamp is applied to the ref the flush reads.
  const stampSeen = (): void => {
    if (!p.seenKey) return;
    p.logs = leaveSeen(p.logs, p.seenKey, Date.now());
    p.dirty.add(p.seenKey);
    p.seenKey = null;
  };

  const revise = useCallback(
    (key: string, id: string, userId: string, body: ChatBody): void => {
      holdBack(key, { id, userId, body });
      setLogs((all) => reviseLog(all, key, id, userId, body));
      mark(key);
    },
    [mark],
  );

  const markRead = useCallback((key: string): void => setLogs((all) => readLog(all, key)), []);

  const deleteMessage = useCallback(
    (id: string): boolean => {
      const keys = Object.keys(p.logs).filter((k) => p.logs[k]!.messages.some((m) => m.id === id));
      if (keys.length === 0) return false;
      setLogs((all) => forget(all, id));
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

  // A saved scope has landed: merge it under the live logs, apply the revisions
  // held back for it, mark it loaded, and queue the keys that held live messages
  // or revisions, whose writes were held back (or forgotten, with persistence off) until now.
  const land = (inScope: (key: string) => boolean, saved: Record<string, SavedLog>, markLoaded: () => void): void => {
    const live = Object.keys(p.logs).filter((k) => inScope(k) && p.logs[k]!.messages.length > 0);
    const pending = [...p.pending].filter(([k]) => inScope(k));
    for (const [k] of pending) p.pending.delete(k);
    const seen = p.seenKey;
    setLogs((all) => {
      let out = all;
      for (const [key, { messages, seenAt }] of Object.entries(saved)) {
        if (messages.length > 0) out = mergeLog(out, key, messages);
        if (seenAt === undefined || !out[key] || out[key]!.seenAt !== undefined) continue;
        out = { ...out, [key]: { ...out[key]!, seenAt } };
        // The log may be on screen already: the divider waits for the stamp the restore just brought.
        if (key === seen) out = enterSeen(out, key);
      }
      for (const [key, list] of pending) for (const { id, userId, body } of list) out = reviseLog(out, key, id, userId, body);
      return out;
    });
    markLoaded();
    for (const key of [...live, ...pending.flatMap(([k]) => (saved[k]?.messages.length ? [k] : []))]) p.dirty.add(key);
    if (p.dirty.size > 0) p.timer ??= setTimeout(flush, SAVE_WINDOW_MS);
  };

  // A Space, or the master switch, starts the record over. The cleanup runs
  // before the body and before the logs are replaced, so it writes the old Space's.
  useEffect(() => {
    // A moved Space's saved logs follow it: after the cleanup's last save under the old id, before the loads below.
    const from = spaceId && spaceMovedFrom(spaceId);
    if (from && spaceId) window.chickadee?.chatHistory?.move(from, spaceId);
    setLogs({});
    p.loaded = { spaceId, keys: new Set(), whispers: false };
    p.pending.clear();
    return () => {
      stampSeen();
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
        const byKey = Object.fromEntries(Object.entries(saved).map(([thread, log]) => [whisperLogKey(thread), log]));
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
      if (p.seenKey === roomId) stampSeen();
      flush();
      setLogs(({ [roomId]: _gone, ...rest }) => rest);
      p.loaded.keys.delete(roomId);
      p.pending.delete(roomId);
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
          thread = { key: bare, members: threadMembers(bare), messages: log.messages.filter((m) => !m.deleted), unread: log.unread.length };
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

  return { logs, threads, append, merge, revise, enterSeen: enter, leaveSeen: leave, markRead, deleteMessage, drop, clear };
}
