import { MAX_CHAT_REV, type ChatBody } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';
import { mentionsSelf } from './chatText';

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
