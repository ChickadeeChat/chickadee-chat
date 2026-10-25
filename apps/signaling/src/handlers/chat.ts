import { randomUUID } from 'node:crypto';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import { whisperRecipients } from '../logic';
import { broadcast, broadcastSpace, isRoomFeatureOff, rememberRoomChat, rememberSpaceChat, reviseRecent, roomChat, send, spaceChat, spaceConnections, switchOn, type Connection } from '../state';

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
 * which the next joiner's `welcome` replays. An `edit` replaces its line's box
 * there instead, and one naming another user's line is dropped whole.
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
    else if (reviseRecent(spaceChat, conn.space, line) === 'foreign') return;
    broadcastSpace(conn.space, out, conn);
    return;
  }
  if (!conn.room) return;
  const room = conn.room.slice(conn.space.length + 1);
  if (!msg.edit) rememberRoomChat(conn.room, { ...line, room });
  else if (reviseRecent(roomChat, conn.room, line) === 'foreign') return;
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
