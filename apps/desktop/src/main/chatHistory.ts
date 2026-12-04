import { basename, dirname, join } from 'node:path';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { app } from 'electron';
import { handleInvoke, handleSend } from './ipcHandle';
import { atomicWriteFileSync } from './atomicWrite';
import { keepNewerAside } from './jsonStore';
import {
  type ChatLogStore,
  type SavedChatLog,
  type StoredChatMessage,
  chatLogKey,
  clearRoomLog,
  clearSpaceLogs,
  clearWhisperLogs,
  emptyStore,
  moveSpaceLogs,
  normalizeStore,
  normalizeStoredMessage,
  putRoomLog,
  savedLog,
  whisperLogs,
} from './chatHistoryLogic';

/**
 * The renderer sends the WHOLE room buffer once per window and main replaces that
 * room's entry: idempotent and self-healing, unlike per-message appends, which
 * would need reconciliation after any drop.
 */

let store: ChatLogStore = emptyStore();
let loaded = false;
/** Writes are coalesced here; a chat burst must not hit the disk per message. */
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

/** A window opened by the first save, never a debounce: steady chat would push a debounced write back for good. */
export const FLUSH_WINDOW_MS = 1500;

function historyPath(): string {
  return join(app.getPath('userData'), 'chat-history.json');
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const path = historyPath();
    // "Can't parse it? start over", with no backup as settings.json keeps: a second
    // copy of chat text is one Clear history would have to find. Losing scrollback is survivable.
    if (existsSync(path)) {
      const json: unknown = JSON.parse(readFileSync(path, 'utf8'));
      keepNewerAside(path, json, app.getVersion(), 'chat history');
      store = normalizeStore(json);
    }
  } catch (err) {
    // Only the kind: V8's JSON errors quote the text, and this text is chat.
    console.error('failed to read chat-history.json', (err as NodeJS.ErrnoException).code ?? (err as Error).name);
    store = emptyStore();
  }
}

function flush(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!dirty) return;
  dirty = false;
  try {
    if (store.order.length === 0) {
      // Nothing left to keep: remove the file rather than leaving an empty shell.
      rmSync(historyPath(), { force: true });
      return;
    }
    atomicWriteFileSync(historyPath(), JSON.stringify({ ...store, writtenBy: app.getVersion() }));
  } catch (err) {
    console.error('failed to write chat-history.json', err);
  }
}

function scheduleFlush(): void {
  dirty = true;
  flushTimer ??= setTimeout(flush, FLUSH_WINDOW_MS);
}

export function configureChatHistory(): void {
  load();

  handleInvoke(
    'chickadee:chat-history-load',
    (_e, spaceId: unknown, roomId: unknown): SavedChatLog => {
      if (typeof spaceId !== 'string' || typeof roomId !== 'string') return { messages: [] };
      load();
      return savedLog(store, chatLogKey(spaceId, roomId));
    },
  );

  handleInvoke('chickadee:chat-history-load-whispers', (_e, spaceId: unknown): Record<string, SavedChatLog> => {
    if (typeof spaceId !== 'string') return {};
    load();
    return whisperLogs(store, spaceId);
  });

  // Fire-and-forget: the renderer owns the capped buffer, so a dropped save is
  // corrected by the next one rather than needing an ack.
  handleSend(
    'chickadee:chat-history-save',
    (_e, spaceId: unknown, roomId: unknown, messages: unknown, seenAt?: unknown) => {
      if (typeof spaceId !== 'string' || typeof roomId !== 'string') return;
      if (!Array.isArray(messages)) return;
      load();
      const clean = messages
        .map(normalizeStoredMessage)
        .filter((m): m is StoredChatMessage => m !== null);
      const seen = typeof seenAt === 'number' && Number.isFinite(seenAt) && seenAt > 0 ? seenAt : undefined;
      store = putRoomLog(store, chatLogKey(spaceId, roomId), clean, seen);
      scheduleFlush();
    },
  );

  handleSend('chickadee:chat-history-move', (_e, from: unknown, to: unknown) => {
    if (typeof from !== 'string' || typeof to !== 'string' || from === to) return;
    load();
    store = moveSpaceLogs(store, from, to);
    scheduleFlush();
  });

  handleInvoke(
    'chickadee:chat-history-clear',
    (_e, scope: unknown): void => {
      load();
      const room = typeof scope === 'object' && scope !== null ? (scope as Record<string, unknown>) : null;
      store =
        scope === 'whispers'
          ? clearWhisperLogs(store)
          : typeof room?.spaceId === 'string' && typeof room.roomId === 'string'
            ? clearRoomLog(store, chatLogKey(room.spaceId, room.roomId))
            : typeof room?.spaceId === 'string' && room.roomId === undefined
              ? clearSpaceLogs(store, room.spaceId)
              : clearRoomLog(store);
      dirty = true;
      // Clearing is a privacy action, so it hits the disk immediately rather
      // than waiting out the debounce.
      flush();
      // The copy keepNewerAside made holds the lines just cleared.
      try {
        const dir = dirname(historyPath());
        const prefix = `${basename(historyPath())}.newer-`;
        for (const name of readdirSync(dir)) if (name.startsWith(prefix)) rmSync(join(dir, name), { force: true });
      } catch {
        /* best effort */
      }
    },
  );

  handleInvoke('chickadee:chat-history-stats', (): { bytes: number; rooms: number } => {
    load();
    return { bytes: JSON.stringify(store).length, rooms: store.order.length };
  });
}

/**
 * Write anything still pending. `will-quit` can't await, and `atomicWriteFileSync`
 * is synchronous, so the last messages of a session survive a clean quit.
 */
export function flushChatHistory(): void {
  flush();
}
