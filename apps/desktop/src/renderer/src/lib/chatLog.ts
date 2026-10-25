import { MAX_CHAT_REV, WHISPER_LOG_PREFIX, type ChatBody } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';
import { mentionsSelf } from './chatText';
import { unreadPreviewedIn } from './whisper';

export interface ChatLog {
  messages: ChatMessage[];
  /** Missed while this log was not on screen, plus every mention. */
  unread: number;
}

export const EMPTY_LOG: ChatLog = { messages: [], unread: 0 };

export const isWhisperKey = (key: string): boolean => key.startsWith(WHISPER_LOG_PREFIX);

const tombstone = (held: ChatMessage, rev: number): ChatMessage => {
  const { replyTo: _r, image: _i, mentioned: _m, ...rest } = held;
  return { ...rest, text: '', rev, deleted: true };
};

/** The sealed body of our own edit (`text`) or deletion (null) of `held`; null when there is nothing to send. */
export function reviseBody(held: ChatMessage, text: string | null): ChatBody | null {
  const rev = (held.rev ?? 0) + 1;
  if (held.deleted || rev > MAX_CHAT_REV) return null;
  if (text === null) return { text: '', rev, deleted: true };
  const trimmed = text.trim();
  if ((!trimmed && !held.image) || trimmed === held.text) return null;
  return { text: trimmed, ...(held.replyTo ? { replyTo: held.replyTo } : {}), ...(held.image ? { image: held.image } : {}), rev };
}

/**
 * `held` with a revision applied, or null to ignore it: only the line's own
 * author (the server-stamped `userId`) may revise it, only upward, and never a
 * deleted one or a roll. An edit takes the text alone; the rest stays as first seen.
 */
export function reviseMessage(
  held: ChatMessage,
  userId: string,
  body: ChatBody,
  selfName: string,
  names: readonly string[],
): ChatMessage | null {
  const rev = body.rev ?? 0;
  if (held.roll || held.userId !== userId || held.deleted || rev <= (held.rev ?? 0)) return null;
  if (body.deleted) return tombstone(held, rev);
  const { mentioned: _m, ...rest } = held;
  return { ...rest, text: body.text, rev, ...(!held.self && mentionsSelf(body.text, selfName, names) ? { mentioned: true } : {}) };
}

/** `first` with the content of `later`, the copy holding the higher revision; `at` and the rest stay first's. */
function withContent(first: ChatMessage, later: ChatMessage): ChatMessage {
  // A roll is final: whichever copy holds it wins whole, so no revision or tombstone touches it.
  if (first.roll || later.roll) return first.roll ? first : later;
  // A tombstone for an id not yet held names whoever sent the delete, and only the line's author may delete it.
  if (first.userId !== later.userId) return first.deleted ? later : first;
  if (first.deleted || (later.rev ?? 0) <= (first.rev ?? 0)) return first;
  if (later.deleted) return tombstone(first, later.rev!);
  const { mentioned: _m, ...rest } = first;
  return { ...rest, text: later.text, rev: later.rev, ...(later.mentioned ? { mentioned: true } : {}) };
}

/**
 * Two logs of one channel as one: a duplicate id keeps its first copy (a
 * restored log written before ids were unique can hold collisions, and a replay
 * repeats what a restore already has) but takes the content of the higher
 * revision, and `at` orders them, since a replay can land on either side of a
 * disk restore. The sort is stable, so equal stamps keep the order given.
 */
export function mergeChatMessages(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of [...a, ...b]) {
    const first = byId.get(m.id);
    byId.set(m.id, first ? withContent(first, m) : m);
  }
  return [...byId.values()].sort((x, y) => x.at - y.at).slice(-MAX_MESSAGES);
}

export type LogRecord = Record<string, ChatLog>;

/** A second copy of a held id never replaces the first, and counts no unread. */
export function arrive(all: LogRecord, key: string, message: ChatMessage, countUnread: boolean): LogRecord {
  const log = all[key] ?? EMPTY_LOG;
  const fresh = !log.messages.some((m) => m.id === message.id);
  return { ...all, [key]: { messages: mergeChatMessages(log.messages, [message]), unread: log.unread + (countUnread && fresh ? 1 : 0) } };
}

export function mergeLog(all: LogRecord, key: string, incoming: ChatMessage[]): LogRecord {
  const log = all[key] ?? EMPTY_LOG;
  return { ...all, [key]: { ...log, messages: mergeChatMessages(log.messages, incoming) } };
}

/** A delete of an unknown id leaves a tombstone, so a saved log still loading cannot bring the line back; an edit of one is dropped. */
export function reviseLog(
  all: LogRecord,
  key: string,
  id: string,
  userId: string,
  body: ChatBody,
  now: number,
  selfName = '',
  names: readonly string[] = [],
): LogRecord {
  const log = all[key] ?? EMPTY_LOG;
  const held = log.messages.find((m) => m.id === id);
  if (!held) {
    if (!body.deleted) return all;
    const gone: ChatMessage = { id, userId, senderName: '', text: '', at: now, self: false, rev: body.rev!, deleted: true };
    return { ...all, [key]: { ...log, messages: mergeChatMessages(log.messages, [gone]) } };
  }
  const next = reviseMessage(held, userId, body, selfName, names);
  return next ? { ...all, [key]: { ...log, messages: log.messages.map((m) => (m === held ? next : m)) } } : all;
}

/** Reading a log reads the whispers previewed in it. */
export function readLog(all: LogRecord, key: string): LogRecord {
  let next = all;
  for (const [k, log] of Object.entries(all)) {
    if (!log.unread) continue;
    if (k !== key && !(isWhisperKey(k) && unreadPreviewedIn(log.messages, log.unread, key))) continue;
    if (next === all) next = { ...all };
    next[k] = { ...log, unread: 0 };
  }
  return next;
}

/** Drops an id from every log holding it. */
export function forget(all: LogRecord, id: string): LogRecord {
  let next = all;
  for (const [k, log] of Object.entries(all)) {
    if (!log.messages.some((m) => m.id === id)) continue;
    if (next === all) next = { ...all };
    next[k] = { ...log, messages: log.messages.filter((m) => m.id !== id) };
  }
  return next;
}
