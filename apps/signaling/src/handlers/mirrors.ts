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
 * An absent or unusable `mid` is MINTED rather than dropped: a message the room
 * cannot reply to is worse than one with a server-chosen id.
 *
 * `image` is metadata only — the bytes are pulled peer-to-peer over
 * chat-image-fetch-*, so an image post stays as cheap to relay as a text line.
 *
 * Chat and reactions share this message but are separate room features, so a
 * room can have either switched off without the other. Space chat is neither:
 * only the owner's Space switch stops it, and it reaches every room and the lobby.
 *
 * Every line (never a reaction) also lands in its channel's catch-up buffer,
 * which the next joiner's `welcome` replays.
 */
export function handleChat(conn: Connection, msg: Extract<ClientMessage, { type: 'chat' }>): void {
  const space = msg.scope === 'space';
  if (space ? spaceChatOff.get(conn.space) : isRoomFeatureOff(conn, msg.reaction ? 'reactions' : 'chat')) return;
  const out: Extract<ServerMessage, { type: 'chat' }> = {
    type: 'chat',
    from: conn.peer.id,
    userId: conn.peer.userId,
    text: msg.text,
    reaction: msg.reaction,
    mid: msg.mid ?? randomUUID(),
    replyTo: msg.replyTo,
    image: msg.image,
    ...(space ? { scope: 'space' as const } : {}),
  };
  const line = !msg.reaction && {
    userId: out.userId,
    mid: out.mid,
    name: conn.peer.displayName,
    text: out.text,
    ...(out.replyTo ? { replyTo: out.replyTo } : {}),
    ...(out.image ? { image: out.image } : {}),
    at: Date.now(),
  };
  if (space) {
    if (line) rememberSpaceChat(conn.space, line);
    broadcastSpace(conn.space, out, conn);
    return;
  }
  if (line && conn.room) rememberRoomChat(conn.room, line);
  broadcast(conn.room, out, conn.peer.id);
}

/**
 * Stamped like chat, delivered to the named members alone, and buffered nowhere.
 * Neither the owner's Space chat switch nor a room's chat feature applies: only
 * the receiver's own Chat switch stops a whisper, and its client enforces that.
 */
export function handleWhisper(conn: Connection, msg: Extract<ClientMessage, { type: 'whisper' }>): void {
  const out: Extract<ServerMessage, { type: 'whisper' }> = {
    type: 'whisper',
    from: conn.peer.id,
    userId: conn.peer.userId,
    to: msg.to.filter((userId) => userId !== conn.peer.userId),
    mid: msg.mid ?? randomUUID(),
    text: msg.text,
    replyTo: msg.replyTo,
    image: msg.image,
  };
  for (const target of whisperRecipients(spaceConnections.get(conn.space)?.values() ?? [], out.to, conn.peer.userId)) {
    send(target.socket, out);
  }
}
