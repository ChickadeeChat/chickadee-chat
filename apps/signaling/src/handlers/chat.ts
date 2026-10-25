import { randomUUID } from 'node:crypto';
import { rollDice, type ClientMessage, type ServerMessage } from '@chickadee/shared';
import { whisperRecipients } from '../logic';
import {
  broadcast,
  broadcastSpace,
  isRoomFeatureOff,
  rememberRoomChat,
  rememberSpaceChat,
  reviseRecent,
  roomChat,
  send,
  spaceChat,
  spaceConnections,
  spendRollToken,
  switchOn,
  type Connection,
} from '../state';

/**
 * `userId` is stamped from the connection, never read off the wire: the same
 * rule as `from`, and the only trustworthy way for a receiver to attribute a
 * message, since session ids are reminted on every reconnect.
 *
 * A line's `box` is opaque: the server relays and buffers it unread, and its
 * `mid` is the sender's (parse drops a line without one), since the box is
 * bound to it. A reaction is plaintext and gets a server-minted `mid`.
 *
 * Chat and reactions share this message but are separate room features, so a
 * room can have either switched off without the other. Space chat is neither:
 * only the owner's Space switch stops it, and it reaches every room and the lobby.
 *
 * Every line (never a reaction) also lands in its channel's catch-up buffer,
 * which the next joiner's `welcome` replays. An `edit` replaces its sender's
 * line's box there instead, one naming the sender's roll is dropped whole, and
 * any other is relayed unbuffered: receivers refuse it unless it is the author's.
 */
export function handleChat(conn: Connection, msg: Extract<ClientMessage, { type: 'chat' }>): void {
  const space = 'box' in msg && msg.scope === 'space';
  if (space ? switchOn(conn.space, 'spaceChatOff') : isRoomFeatureOff(conn, 'reaction' in msg ? 'reactions' : 'chat')) return;
  const stamp = { type: 'chat' as const, from: conn.peer.id, userId: conn.peer.userId };
  if ('reaction' in msg) {
    broadcast(conn.room, { ...stamp, reaction: true, text: msg.text, mid: randomUUID() }, conn.peer.id);
    return;
  }
  const out: Extract<ServerMessage, { type: 'chat'; box: string }> = {
    ...stamp,
    mid: msg.mid,
    box: msg.box,
    ...(space ? { scope: 'space' as const } : {}),
    ...(msg.edit ? { edit: true as const } : {}),
  };
  const line = { userId: out.userId, mid: out.mid, name: conn.peer.displayName, box: out.box, at: Date.now() };
  if (space) {
    if (!msg.edit) rememberSpaceChat(conn.space, line);
    else if (reviseRecent(spaceChat, conn.space, line) === 'final') return;
    broadcastSpace(conn.space, out, conn);
    return;
  }
  if (!conn.room) return;
  const room = conn.room.slice(conn.space.length + 1);
  if (!msg.edit) rememberRoomChat(conn.room, { ...line, room });
  else if (reviseRecent(roomChat, conn.room, line) === 'final') return;
  broadcast(conn.room, { ...out, room }, conn.peer.id);
}

/**
 * Stamped like chat, delivered to the named members alone, and buffered nowhere.
 * Neither the owner's Space chat switch nor a room's chat feature applies: only
 * the receiver's own Chat switch stops a whisper, and its client enforces that.
 */
export function handleWhisper(conn: Connection, msg: Extract<ClientMessage, { type: 'whisper' }>): void {
  const out = {
    type: 'whisper' as const,
    from: conn.peer.id,
    userId: conn.peer.userId,
    to: msg.to.filter((userId) => userId !== conn.peer.userId),
    mid: msg.mid,
    box: msg.box,
    ...(msg.edit ? { edit: true as const } : {}),
  };
  // Each session gets its own wrapped key alone: the whole map would tell every recipient who else was sent it.
  for (const target of whisperRecipients(spaceConnections.get(conn.space)?.values() ?? [], out.to, conn.peer.userId)) {
    const key = msg.keys[target.peer.id];
    if (key !== undefined) send(target.socket, { ...out, keys: { [target.peer.id]: key } });
  }
}

/**
 * The server rolls, so no client chooses a result or re-rolls one quietly, and it
 * mints the `mid`, so no earlier line can share it. Gated like a line, plus a
 * per-user token bucket. The sender gets its own roll back, since nothing echoes
 * it locally. With `to` it is a whisper roll: delivered like a whisper, to the
 * asking connection too, and buffered nowhere.
 */
export function handleRoll(conn: Connection, msg: Extract<ClientMessage, { type: 'roll' }>): void {
  const to = msg.to?.filter((userId) => userId !== conn.peer.userId);
  const space = !to && msg.scope === 'space';
  const roomId = to || space ? null : conn.room;
  if (to ? to.length === 0 : space ? switchOn(conn.space, 'spaceChatOff') : !roomId || isRoomFeatureOff(conn, 'chat')) return;
  if (!spendRollToken(conn.space, conn.peer.userId)) return;
  const reply = msg.replyTo ? { replyTo: msg.replyTo } : {};
  const out = {
    type: 'roll' as const,
    from: conn.peer.id,
    userId: conn.peer.userId,
    mid: randomUUID(),
    roll: { spec: msg.spec, values: rollDice(msg.spec) },
    ...reply,
  };
  if (to) {
    const whisper = { ...out, to };
    for (const target of whisperRecipients(spaceConnections.get(conn.space)?.values() ?? [], to, conn.peer.userId)) send(target.socket, whisper);
    send(conn.socket, whisper);
    return;
  }
  const entry = { userId: out.userId, mid: out.mid, name: conn.peer.displayName, roll: out.roll, ...reply, at: Date.now() };
  if (space || !roomId) {
    rememberSpaceChat(conn.space, entry);
    broadcastSpace(conn.space, { ...out, scope: 'space' });
    return;
  }
  const room = roomId.slice(conn.space.length + 1);
  rememberRoomChat(roomId, { ...entry, room });
  broadcast(roomId, { ...out, room });
}
