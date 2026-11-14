import { MAX_CHAT_REV, WHISPER_LOG_PREFIX, type ChatBody } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';

export interface ChatLog {
  messages: ChatMessage[];
  /** The ids of held, not-deleted messages missed while this log was not on screen, plus every mention. */
  unread: readonly string[];
  /** ms on the receiver's clock when the log was last on screen; saved with the log. */
  seenAt?: number;
  /** Id of the first line that arrived since `seenAt`, where the "New" divider sits; set on entering the screen, session-only. */
  newFrom?: string | null;
  /** Id of a full replay's oldest line we did not hold, where "Earlier messages missed" sits; session-only. */
  gapBefore?: string;
  /** Ids of deleted lines whose tombstones the cap has dropped, newest last, refused if they arrive again; session-only. */
  gone?: readonly string[];
}

export const EMPTY_LOG: ChatLog = { messages: [], unread: [] };

export const isWhisperKey = (key: string): boolean => key.startsWith(WHISPER_LOG_PREFIX);

const tombstone = (held: ChatMessage, rev: number): ChatMessage => {
  const { replyTo: _r, image: _i, ...rest } = held;
  return { ...rest, text: '', rev, deleted: true };
};

/** Whether we may edit or delete `msg` for everyone. A roll is final: deleting one would let its player re-roll in secret. */
export const revisable = (msg: ChatMessage): boolean => msg.self && !msg.deleted && !msg.roll && (msg.rev ?? 0) < MAX_CHAT_REV;

/** The sealed body of our own edit (`text`) or deletion (null) of `held`; null when there is nothing to send. */
export function reviseBody(held: ChatMessage, text: string | null): ChatBody | null {
  if (!revisable(held)) return null;
  const rev = (held.rev ?? 0) + 1;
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
export function reviseMessage(held: ChatMessage, userId: string, body: ChatBody): ChatMessage | null {
  const rev = body.rev ?? 0;
  if (held.roll || held.userId !== userId || held.deleted || rev <= (held.rev ?? 0)) return null;
  if (body.deleted) return tombstone(held, rev);
  return { ...held, text: body.text, rev };
}

/** `first` with the content of `later`, the copy holding the higher revision; `at` and the rest stay first's. */
function withContent(first: ChatMessage, later: ChatMessage): ChatMessage {
  // A roll is final: whichever copy holds it wins whole, so no revision or tombstone touches it.
  if (first.roll || later.roll) return first.roll ? first : later;
  // A tombstone keeps its author, so another member reusing a deleted line's id cannot take its place.
  if (first.userId !== later.userId) return first;
  if (first.deleted || (later.rev ?? 0) <= (first.rev ?? 0)) return first;
  if (later.deleted) return tombstone(first, later.rev!);
  return { ...first, text: later.text, rev: later.rev };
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

const without = (unread: readonly string[], id: string): readonly string[] => (unread.includes(id) ? unread.filter((u) => u !== id) : unread);

// A merge can drop an unread line by the cap slice, or delete it by a replayed or restored tombstone. A deletion
// outlives its tombstone: once the cap drops it, the line would otherwise come back as new if its box is relayed again.
function merged(log: ChatLog, incoming: ChatMessage[], unread = log.unread): ChatLog {
  const { gone } = log;
  if (gone?.length) incoming = incoming.filter((m) => !gone.includes(m.id));
  const messages = mergeChatMessages(log.messages, incoming);
  const out: ChatLog = { ...log, messages, unread };
  if (messages.length === MAX_MESSAGES) {
    const kept = new Set(messages.map((m) => m.id));
    const dropped = [...log.messages, ...incoming].flatMap((m) => (m.deleted && !kept.has(m.id) ? [m.id] : []));
    if (dropped.length) out.gone = [...(gone ?? []), ...dropped].slice(-MAX_MESSAGES);
  }
  if (unread.length === 0) return out;
  const live = new Set(messages.flatMap((m) => (m.deleted ? [] : [m.id])));
  return unread.every((id) => live.has(id)) ? out : { ...out, unread: unread.filter((id) => live.has(id)) };
}

/** A second copy of a held id never replaces the first, and counts no unread. */
export function arrive(all: LogRecord, key: string, message: ChatMessage, countUnread: boolean, now: number): LogRecord {
  const log = all[key] ?? EMPTY_LOG;
  const fresh = !log.messages.some((m) => m.id === message.id);
  const next = merged(log, [message], countUnread && fresh ? [...log.unread, message.id] : log.unread);
  // Sending is looking: it drops the divider.
  return { ...all, [key]: message.self ? { ...next, seenAt: now, newFrom: null } : next };
}

/**
 * A replay (`unseen`: the log is not on screen) counts unread for others' lines newer than `seenAt`. A `full`
 * replay whose oldest line we did not hold marks `gapBefore`. No `replay` is a disk restore, which clears the
 * mark when it holds that line after all.
 */
export function mergeLog(all: LogRecord, key: string, incoming: ChatMessage[], replay?: { unseen: boolean; full: boolean }): LogRecord {
  const log = all[key] ?? EMPTY_LOG;
  const { seenAt } = log;
  const held = new Set(log.messages.map((m) => m.id));
  // A replayed tombstone of a line we do not hold has nothing to hide (useChatLogs holds one back while the saved log loads); a restored one is our own record.
  if (replay) incoming = incoming.filter((m) => !m.deleted || held.has(m.id));
  let unread = log.unread;
  if (replay?.unseen && seenAt !== undefined) {
    const fresh = incoming.filter((m) => !m.self && !m.deleted && !held.has(m.id) && m.at > seenAt).map((m) => m.id);
    if (fresh.length) unread = [...unread, ...fresh];
  }
  const next = merged(log, incoming, unread);
  if (replay?.full) {
    const floor = incoming.reduce<ChatMessage | undefined>((lo, m) => (!lo || m.at < lo.at ? m : lo), undefined);
    if (floor && !held.has(floor.id)) next.gapBefore = floor.id;
  } else if (!replay && log.gapBefore && incoming.some((m) => m.id === log.gapBefore)) {
    delete next.gapBefore;
  }
  return { ...all, [key]: next };
}

/** The log comes on screen: the divider goes before its first line newer than `seenAt`, if an older line sits above it. */
export function enterSeen(all: LogRecord, key: string): LogRecord {
  const log = all[key];
  if (!log) return all;
  const { seenAt } = log;
  const first = seenAt === undefined ? -1 : log.messages.findIndex((m) => !m.self && !m.deleted && m.at > seenAt);
  const newFrom = first > 0 && log.messages.slice(0, first).some((m) => !m.deleted) ? log.messages[first]!.id : null;
  return (log.newFrom ?? null) === newFrom ? all : { ...all, [key]: { ...log, newFrom } };
}

/** The log goes off screen; `newFrom` stays until the next enter re-snapshots it. */
export function leaveSeen(all: LogRecord, key: string, now: number): LogRecord {
  const log = all[key];
  return log ? { ...all, [key]: { ...log, seenAt: now } } : all;
}

/** A revision of an id the log does not hold is dropped: a placeholder for each would let anyone push real lines out of the log. */
export function reviseLog(all: LogRecord, key: string, id: string, userId: string, body: ChatBody): LogRecord {
  const log = all[key];
  const held = log?.messages.find((m) => m.id === id);
  if (!log || !held) return all;
  const next = reviseMessage(held, userId, body);
  if (!next) return all;
  const messages = log.messages.map((m) => (m === held ? next : m));
  if (!next.deleted) return { ...all, [key]: { ...log, messages } };
  // A marker on the line now hidden moves to the next line still shown, or the lines after it would lose it.
  const after = messages.slice(messages.indexOf(next) + 1).find((m) => !m.deleted)?.id;
  const out: ChatLog = { ...log, messages, unread: without(log.unread, id) };
  if (log.newFrom === id) out.newFrom = after ?? null;
  if (log.gapBefore === id) {
    if (after) out.gapBefore = after;
    else delete out.gapBefore;
  }
  return { ...all, [key]: out };
}

/** Reading a log reads the whispers whose unread lines all previewed in it. */
export function readLog(all: LogRecord, key: string): LogRecord {
  let next = all;
  for (const [k, log] of Object.entries(all)) {
    if (log.unread.length === 0) continue;
    if (k !== key && !(isWhisperKey(k) && log.unread.every((id) => log.messages.find((m) => m.id === id)?.shownIn === key))) continue;
    if (next === all) next = { ...all };
    next[k] = { ...log, unread: [] };
  }
  return next;
}

/** Drops an id from every log holding it. */
export function forget(all: LogRecord, id: string): LogRecord {
  let next = all;
  for (const [k, log] of Object.entries(all)) {
    if (!log.messages.some((m) => m.id === id)) continue;
    if (next === all) next = { ...all };
    next[k] = { ...log, messages: log.messages.filter((m) => m.id !== id), unread: without(log.unread, id) };
  }
  return next;
}
