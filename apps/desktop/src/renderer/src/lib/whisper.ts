import { WHISPER_LOG_PREFIX, type SpacePresence } from '@chickadee/shared';
import { SPACE_CHAT_KEY } from '../hooks/useChatLog';

/**
 * A thread is the set of people in it besides you, so one set of people is one
 * thread wherever a whisper starts. JSON rather than a joined string, because a
 * userId may hold any character a separator could be.
 */
export function threadKey(userIds: Iterable<string>, selfId: string): string {
  const members = new Set(userIds);
  members.delete(selfId);
  return JSON.stringify([...members].sort());
}

export function threadMembers(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string') : [];
  } catch {
    return [];
  }
}

export const whisperLogKey = (key: string): string => WHISPER_LOG_PREFIX + key;

/** A thread's entry in `whisperThreadPrefs`; NUL-joined like main's log keys. */
export const threadPrefKey = (spaceId: string, key: string): string => `${spaceId}\0${key}`;

/**
 * The log a whisper previews in: the room while in one, else the Space log. A
 * channel whose chat is switched off shows no previews; the Whispers tab still
 * holds the whisper.
 */
export function previewLog(p: { roomId: string | null; roomChatOff: boolean; spaceChatOff: boolean }): string | null {
  if (p.roomId) return p.roomChatOff ? null : p.roomId;
  return p.spaceChatOff ? null : SPACE_CHAT_KEY;
}

/** Online in the Space with Chat on and a whisper key (so the current Space key): the only people a whisper reaches. */
export function isWhisperable(presence: readonly SpacePresence[], userId: string): boolean {
  return presence.some((p) => p.peer.userId === userId && p.leftAt === undefined && !p.peer.whispersOff && p.peer.whisperKey !== '');
}

export function undeliveredTo(members: readonly string[], presence: readonly SpacePresence[]): string[] {
  return members.filter((m) => !isWhisperable(presence, m));
}

export type WhisperCommand = { kind: 'w' | 'r'; rest: string } | null;

/** `/w <name> [text]` or `/r [text]` at the start of the composer. */
export function parseWhisperCommand(text: string): WhisperCommand {
  const match = /^\/([wr])(?:\s+([\s\S]*))?$/i.exec(text);
  if (!match) return null;
  return { kind: match[1]!.toLowerCase() as 'w' | 'r', rest: match[2] ?? '' };
}

/**
 * The person `/w` names at the start of `rest`, and what follows. A whole name
 * wins (the longest, so "Ada Love" beats "Ada"), then a word that starts exactly
 * one name. Names may hold spaces, so the first word alone cannot decide.
 */
export function resolveWhisperName(
  rest: string,
  candidates: readonly { userId: string; name: string }[],
): { userId: string; rest: string } | null {
  const lower = rest.toLowerCase();
  let best: { userId: string; name: string } | null = null;
  for (const c of candidates) {
    const name = c.name.toLowerCase();
    if (!name || !lower.startsWith(name)) continue;
    const next = rest.charAt(name.length);
    if (next && !/\s/.test(next)) continue;
    if (!best || c.name.length > best.name.length) best = c;
  }
  if (best) return { userId: best.userId, rest: rest.slice(best.name.length).trimStart() };
  const word = /^\S+/.exec(rest)?.[0];
  if (!word) return null;
  const hits = candidates.filter((c) => c.name.toLowerCase().startsWith(word.toLowerCase()));
  return hits.length === 1 ? { userId: hits[0]!.userId, rest: rest.slice(word.length).trimStart() } : null;
}
