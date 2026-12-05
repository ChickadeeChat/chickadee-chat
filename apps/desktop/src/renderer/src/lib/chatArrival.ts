import { formatRoll, type ChatBody, type ChatReplay, type DiceRoll, type ServerMessage } from '@chickadee/shared';
import { SOMEONE, type SeenPeer } from './peerBoxes';
import { SPACE_CHAT_KEY, type ChatChannel, type ChatMessage } from './chatTypes';
import { mentionsSelf } from './chatText';
import type { NotifyKind } from './notify';

export type ArrivalLog =
  | { kind: 'space' | 'room' }
  | { kind: 'whisper'; thread: string; previewKey: string | null; openThread: string | null; muted: boolean };

/** What the arrival is judged against, read by the caller at the moment it lands. */
export interface Scene {
  now: number;
  selfName: string;
  peers: readonly SeenPeer[];
  channel: ChatChannel;
  chatVisible: boolean;
  focused: boolean;
  inRoom: boolean;
  /** A line's settings, which a whisper ignores: `spaceChatInCall === 'all'`, and `taskbarBadge === 'pings'`. */
  spaceCueInCall: boolean;
  taskbarPingsOnly: boolean;
}

/** One arrival, decided: the hook applies it and decides nothing; null drops it. */
export interface Arrival {
  message: ChatMessage;
  cue: 'chat' | 'chat-mention' | null;
  countUnread: boolean;
  taskbar: boolean;
  /** The hook names it by `chatToastId`. */
  notify: { kind: NotifyKind; title: string; body: string } | null;
  speak: boolean;
  /** It @-mentions us: what Mentions only read-aloud reads. */
  mentioned: boolean;
}

/** How long before its arrival a line's sealed send time may lie: a day, because a member's clock can be hours off (a PC that also boots Linux can read UTC as local time). */
export const STALE_LINE_MS = 24 * 60 * 60 * 1000;

/** A line sealed long before it arrives is an old box a server kept and relays again: dropped, live or in a catch-up. */
export const isStaleLine = (body: ChatBody, arrivedAt: number): boolean => body.at !== undefined && body.at < arrivedAt - STALE_LINE_MS;

/**
 * A chat toast's id: its Space and log, and a mention's line. A whisper's names no line, so the thread's next toast
 * replaces it and the thread being seen withdraws it; a click acts only while that Space (and a room's room) is open.
 */
export const chatToastId = (spaceId: string, logKey: string, mid?: string): string => [spaceId, logKey, ...(mid ? [mid] : [])].join('\0');

/** A chat toast's parts, or null for another feature's toast. */
export function chatToastOf(id: string): { spaceId: string; logKey: string; mid?: string } | null {
  const [spaceId = '', logKey, mid, ...rest] = id.split('\0');
  return logKey && rest.length === 0 ? { spaceId, logKey, ...(mid ? { mid } : {}) } : null;
}

export function arrivalOf(
  log: ArrivalLog,
  wire: { mid: string; userId: string; from: string },
  body: ChatBody,
  scene: Scene,
): Arrival | null {
  // A deletion is an edit; on a fresh line it would land as an empty bubble, where its replay lands hidden.
  if (body.deleted || isStaleLine(body, scene.now)) return null;
  const sender = scene.peers.find((p) => p.id === wire.from);
  const senderName = sender?.displayName ?? SOMEONE;
  const base = {
    id: wire.mid,
    userId: wire.userId,
    senderName,
    text: body.text,
    at: scene.now,
    self: false,
    voicePreference: sender?.voicePreference ?? '',
    ...(body.replyTo ? { replyTo: body.replyTo } : {}),
    ...(body.image ? { image: body.image } : {}),
  };

  if (log.kind === 'whisper') {
    const { previewKey, thread } = log;
    const message: ChatMessage = { ...base, thread, ...(previewKey ? { shownIn: previewKey } : {}) };
    const shown =
      scene.chatVisible &&
      (scene.channel === 'whispers'
        ? log.openThread === thread
        : previewKey !== null && scene.channel === (previewKey === SPACE_CHAT_KEY ? 'space' : 'room'));
    // Muted keeps the badge and the dot; only what interrupts goes quiet.
    const loud = !log.muted;
    return {
      message,
      // The mention cue is for a whisper you would miss; one already on screen is a conversation.
      cue: loud ? (shown ? 'chat' : 'chat-mention') : null,
      countUnread: !shown,
      taskbar: loud && !scene.focused,
      notify: loud && !scene.focused ? { kind: 'whisper', title: `${senderName} whispered you`, body: body.text || 'Photo' } : null,
      speak: false,
      mentioned: false,
    };
  }

  const space = log.kind === 'space';
  const mentioned = mentionsSelf(
    body.text,
    scene.selfName,
    scene.peers.map((p) => p.displayName).filter(Boolean),
  );
  return {
    message: base,
    // In a call a Space message must not talk over it, unless it names you or the user asked for every one.
    cue: space && scene.inRoom && !mentioned && !scene.spaceCueInCall ? null : mentioned ? 'chat-mention' : 'chat',
    // A mention counts even with its channel on screen; everything else only while it is hidden.
    countUnread: mentioned || !(scene.chatVisible && scene.channel === log.kind),
    taskbar: !scene.focused && (mentioned || !scene.taskbarPingsOnly),
    // Chat has no toast of its own (too noisy), but being named while elsewhere warrants one.
    notify: mentioned && !scene.focused ? { kind: 'mention', title: `${senderName} mentioned you`, body: body.text } : null,
    // A voiced line was already spoken into the call in its sender's own voice.
    speak: !body.voiced && !(space && scene.inRoom),
    mentioned,
  };
}

type Roll = Extract<ServerMessage, { type: 'roll' }>;

/** What a sealed roll opened to: the dice rolled from its seed and the server's nonce, and the line it replies to. */
export type OpenedRoll = { roll: DiceRoll; replyTo?: string };

/** A roll's plain-text form, which search, read-aloud and a reply's excerpt read. */
export const rollBody = (r: OpenedRoll): ChatBody => ({
  text: formatRoll(r.roll.spec, r.roll.values),
  ...(r.replyTo ? { replyTo: r.replyTo } : {}),
});

/** A sealed roll as it lands: `arrivalOf` over its plain-text form, with the roll attached; our own is silent. */
export function rollArrival(log: ArrivalLog, msg: Roll, opened: OpenedRoll, scene: Scene, selfUserId: string): Arrival {
  const a = arrivalOf(log, msg, rollBody(opened), scene)!;
  const roll = opened.roll;
  if (msg.userId !== selfUserId) return { ...a, message: { ...a.message, roll } };
  return {
    message: { ...a.message, roll, self: true, senderName: scene.selfName },
    cue: null,
    countUnread: false,
    taskbar: false,
    notify: null,
    speak: log.kind !== 'whisper',
    mentioned: false,
  };
}

/** `now - r.ago`: the server stamps a replay with its AGE, never a wall-clock time. */
export function replayOf(
  r: ChatReplay,
  body: ChatBody & { roll?: DiceRoll },
  /** What the entry's `nameBox` opened to. */
  name: string,
  selfUserId: string,
  now: number,
): ChatMessage {
  const self = r.userId === selfUserId;
  return {
    id: r.mid,
    userId: r.userId,
    senderName: name,
    text: body.text,
    at: now - r.ago,
    self,
    ...(body.replyTo ? { replyTo: body.replyTo } : {}),
    ...(body.image ? { image: body.image } : {}),
    ...(body.rev ? { rev: body.rev } : {}),
    ...(body.deleted ? { deleted: true as const } : {}),
    ...(body.roll ? { roll: body.roll } : {}),
  };
}

/** Our own line or whisper as echoed into the log; `extra` carries a whisper's thread, preview and undelivered. */
export function ownMessage(
  id: string,
  userId: string,
  name: string,
  body: ChatBody,
  now: number,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    id,
    userId,
    senderName: name,
    text: body.text,
    at: now,
    self: true,
    ...(body.replyTo ? { replyTo: body.replyTo } : {}),
    ...(body.image ? { image: body.image } : {}),
    ...(body.rev ? { rev: body.rev } : {}),
    ...(body.deleted ? { deleted: true as const } : {}),
    ...extra,
  };
}
