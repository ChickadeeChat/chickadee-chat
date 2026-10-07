import { randomUUID } from 'node:crypto';
import { PEER_MIRRORS, type ClientMessage, type Peer, type PeerMirrorType, type ServerMessage } from '@chickadee/shared';
import { whisperRecipients } from '../logic';
import {
  broadcast,
  broadcastSpace,
  isRoomFeatureOff,
  presenceOf,
  rememberRoomChat,
  rememberSpaceChat,
  send,
  spaceChatOff,
  spaceConnections,
  type Connection,
} from '../state';

type MirrorMessage = Extract<ClientMessage, { type: PeerMirrorType }>;

/**
 * The whole per-peer mirror path: record on `conn.peer`, relay to the room, and
 * fan out space-wide if the mirror's scope says so. Which field it writes and
 * how far it reaches are read from PEER_MIRRORS, so the renderer's reducer and
 * this handler can't drift apart.
 */
export function applyPeerMirror(conn: Connection, msg: MirrorMessage): void {
  // PEER_MIRRORS is keyed by message type, so TypeScript can't correlate the
  // narrowed `msg` with the entry it selects — hence the two casts here.
  const spec = PEER_MIRRORS[msg.type];
  Object.assign(conn.peer, (spec.patch as (p: MirrorMessage) => Partial<Peer>)(msg));

  // A spread relays nothing extra: parse built `msg` fresh through the mirror's `wire`.
  broadcast(conn.room, { ...msg, from: conn.peer.id } as ServerMessage, conn.peer.id);

  if (spec.scope === 'room') return;

  const p = presenceOf(conn.space, conn.peer.userId);
  if (!p) return;

  if (spec.scope === 'space-full') {
    // The room broadcast above only reaches this room; space members elsewhere
    // need the updated Peer too.
    broadcastSpace(conn.space, { type: 'space-peer-update', presence: p }, conn);
    return;
  }

  // conn.peer is the presence record, so the roster stays authoritative for
  // later full syncs even though this broadcast is a delta. The message comes
  // from the table rather than being written here: with it inlined, a second row
  // switched to 'space-delta' would have fanned out the first one's fields and
  // typechecked cleanly.
  if (spec.delta) {
    broadcastSpace(conn.space, spec.delta(conn.peer.userId, conn.peer), conn);
  }
}

/**
 * `userId` is stamped from the connection, never read off the wire — the same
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
 * which the next joiner's `welcome` replays.
 */
export function handleChat(conn: Connection, msg: Extract<ClientMessage, { type: 'chat' }>): void {
  const space = 'box' in msg && msg.scope === 'space';
  if (space ? spaceChatOff.get(conn.space) : isRoomFeatureOff(conn, 'reaction' in msg ? 'reactions' : 'chat')) return;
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
  };
  const line = { userId: out.userId, mid: out.mid, name: conn.peer.displayName, box: out.box, at: Date.now() };
  if (space) {
    rememberSpaceChat(conn.space, line);
    broadcastSpace(conn.space, out, conn);
    return;
  }
  if (!conn.room) return;
  const room = conn.room.slice(conn.space.length + 1);
  rememberRoomChat(conn.room, { ...line, room });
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
  };
  // Each session gets its own wrapped key alone: the whole map would tell every recipient who else was sent it.
  for (const target of whisperRecipients(spaceConnections.get(conn.space)?.values() ?? [], out.to, conn.peer.userId)) {
    const key = msg.keys[target.peer.id];
    if (key !== undefined) send(target.socket, { ...out, keys: { [target.peer.id]: key } });
  }
}
