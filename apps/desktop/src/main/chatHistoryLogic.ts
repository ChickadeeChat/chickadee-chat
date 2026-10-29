/** No Electron imports, so it stays unit-testable: the usual logic/wiring split. */

import { WHISPER_LOG_PREFIX, formatRoll, sanitizeChatImage, sanitizeDiceRoll, type StoredChatMessage } from '@chickadee/shared';

export type { StoredChatMessage };

export interface ChatLogStore {
  /** Room key (`${spaceId}\0${roomId}`) → messages, oldest first.
   *  Insertion order is recency: the least recently written room is first. */
  rooms: Record<string, StoredChatMessage[]>;
  /** Room keys in recency order, oldest first: JSON objects don't guarantee it. */
  order: string[];
}

export const MAX_PERSISTED_MESSAGES_PER_ROOM = 200;
/** Whisper threads count as logs too; the byte budget below is what bounds the file. */
export const MAX_PERSISTED_ROOMS = 40;
/** The per-room and per-count caps bound the common case; this bounds the pathological one (many rooms of maximum-length messages). */
export const MAX_CHAT_HISTORY_BYTES = 2 * 1024 * 1024;

export function emptyStore(): ChatLogStore {
  return { rooms: {}, order: [] };
}

/** The in-memory key for a room. NUL-joined so a spaceId containing ':' can't collide. */
export function chatLogKey(spaceId: string, roomId: string): string {
  return `${spaceId}\0${roomId}`;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** A bad entry drops itself and leaves the rest of the log intact; only an unparseable FILE resets everything. */
export function normalizeStoredMessage(value: unknown): StoredChatMessage | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id) return null;
  if (typeof v.userId !== 'string') return null;
  if (typeof v.text !== 'string') return null;
  if (!isFiniteNumber(v.at)) return null;
  // The SAME validator the wire uses, so a malformed image drops the image and
  // keeps the message on disk exactly as it would on arrival. Bytes never live
  // here; only the hash that addresses them in the chat-image cache.
  const image = sanitizeChatImage(v.image);
  // An image-only post has no text, so emptiness alone is no longer a drop.
  const deleted = v.deleted === true;
  // A roll is rebuilt from its dice, never trusted from the file: its text, faces and bounds are re-derived.
  const roll = v.roll === undefined ? undefined : sanitizeDiceRoll(v.roll);
  if (roll === null) return null;
  if (!v.text && !image && !deleted && !roll) return null;
  return {
    id: v.id,
    userId: v.userId,
    senderName: typeof v.senderName === 'string' ? v.senderName : '',
    text: roll ? formatRoll(roll.spec, roll.values) : v.text,
    at: v.at,
    self: v.self === true,
    ...(typeof v.replyTo === 'string' && v.replyTo ? { replyTo: v.replyTo } : {}),
    ...(image ? { image } : {}),
    ...(typeof v.thread === 'string' && v.thread ? { thread: v.thread } : {}),
    ...(typeof v.shownIn === 'string' && v.shownIn ? { shownIn: v.shownIn } : {}),
    ...(Array.isArray(v.undelivered) && v.undelivered.length
      ? { undelivered: v.undelivered.filter((u): u is string => typeof u === 'string') }
      : {}),
    ...(Number.isSafeInteger(v.rev) && (v.rev as number) > 0 ? { rev: v.rev as number } : {}),
    ...(deleted ? { deleted: true as const } : {}),
    ...(roll ? { roll: { ...roll, ...((v.roll as { verified?: unknown }).verified === true ? { verified: true as const } : {}) } } : {}),
  };
}

export function normalizeStore(value: unknown): ChatLogStore {
  if (!value || typeof value !== 'object') return emptyStore();
  const v = value as Record<string, unknown>;
  const rawRooms = v.rooms && typeof v.rooms === 'object' ? (v.rooms as Record<string, unknown>) : {};

  const rooms: Record<string, StoredChatMessage[]> = {};
  for (const [key, list] of Object.entries(rawRooms)) {
    if (!Array.isArray(list)) continue;
    const messages = list
      .map(normalizeStoredMessage)
      .filter((m): m is StoredChatMessage => m !== null)
      .slice(-MAX_PERSISTED_MESSAGES_PER_ROOM);
    if (messages.length > 0) rooms[key] = messages;
  }

  // Keep only order entries that survived, then append any room the order array
  // didn't mention (a hand-edited or partially-written file).
  const rawOrder = Array.isArray(v.order) ? v.order.filter((k): k is string => typeof k === 'string') : [];
  const order = rawOrder.filter((k) => k in rooms);
  for (const key of Object.keys(rooms)) if (!order.includes(key)) order.push(key);

  return { rooms, order };
}

/** Recency is re-insertion at the end of `order`: the usual insertion-order LRU idiom. Returns a new store; never mutates. */
export function putRoomLog(
  store: ChatLogStore,
  key: string,
  messages: readonly StoredChatMessage[],
): ChatLogStore {
  const rooms = { ...store.rooms };
  const order = store.order.filter((k) => k !== key);

  if (messages.length === 0) {
    // An emptied room is dropped rather than kept as a tombstone.
    delete rooms[key];
    return { rooms, order };
  }

  rooms[key] = messages.slice(-MAX_PERSISTED_MESSAGES_PER_ROOM);
  order.push(key);
  return pruneStore({ rooms, order });
}

/** A Space's whisper thread logs, keyed by thread key. */
export function whisperLogs(store: ChatLogStore, spaceId: string): Record<string, StoredChatMessage[]> {
  const prefix = chatLogKey(spaceId, WHISPER_LOG_PREFIX);
  const out: Record<string, StoredChatMessage[]> = {};
  for (const [key, messages] of Object.entries(store.rooms)) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = messages;
  }
  return out;
}

/** Every log of Space `from` (Space, rooms and whisper threads) under Space `to`, each keeping its place in the LRU order. */
export function moveSpaceLogs(store: ChatLogStore, from: string, to: string): ChatLogStore {
  const prefix = chatLogKey(from, '');
  const rekey = (key: string): string => (key.startsWith(prefix) ? chatLogKey(to, key.slice(prefix.length)) : key);
  return { rooms: Object.fromEntries(Object.entries(store.rooms).map(([key, messages]) => [rekey(key), messages])), order: store.order.map(rekey) };
}

/** Every Space's whisper threads, leaving Space and room logs. */
export function clearWhisperLogs(store: ChatLogStore): ChatLogStore {
  const keep = (key: string): boolean => !key.slice(key.indexOf('\0') + 1).startsWith(WHISPER_LOG_PREFIX);
  return { rooms: Object.fromEntries(Object.entries(store.rooms).filter(([k]) => keep(k))), order: store.order.filter(keep) };
}

export function clearRoomLog(store: ChatLogStore, key?: string): ChatLogStore {
  if (key === undefined) return emptyStore();
  const rooms = { ...store.rooms };
  delete rooms[key];
  return { rooms, order: store.order.filter((k) => k !== key) };
}

/**
 * Drops WHOLE least-recently-used rooms, never truncating one to fit: half a
 * conversation reads as data loss, where a missing older room reads as history
 * aging out.
 */
export function pruneStore(store: ChatLogStore): ChatLogStore {
  let { rooms, order } = { rooms: { ...store.rooms }, order: [...store.order] };

  while (order.length > MAX_PERSISTED_ROOMS) {
    const oldest = order.shift();
    if (oldest !== undefined) delete rooms[oldest];
  }

  // Byte budget last, since evicting for the count cap may already have fixed it.
  // The most-recent room is never evicted: the one the user is looking at has
  // to survive even if it alone exceeds the budget.
  while (order.length > 1 && JSON.stringify({ rooms, order }).length > MAX_CHAT_HISTORY_BYTES) {
    const oldest = order.shift();
    if (oldest !== undefined) delete rooms[oldest];
  }

  return { rooms, order };
}
