import { randomUUID } from 'node:crypto';
import {
  CHAT_MAX_LEN,
  PEER_MIRRORS,
  clampString,
  sanitizeChatId,
  sanitizeChatImage,
  type ClientMessage,
  type Peer,
  type PeerMirrorType,
  type ServerMessage,
} from '@chickadee/shared';
import { broadcast, broadcastSpace, isRoomFeatureOff, spacePresence, type Connection } from '../state';

type MirrorMessage = Extract<ClientMessage, { type: PeerMirrorType }>;

/**
 * The whole per-peer mirror path: clamp, record on `conn.peer`, relay to the
 * room, and fan out space-wide if the mirror's scope says so. Which field it
 * writes and how far it reaches are read from PEER_MIRRORS, so the renderer's
 * reducer and this handler can't drift apart.
 */
export function applyPeerMirror(conn: Connection, msg: MirrorMessage): void {
  // PEER_MIRRORS is keyed by message type, so TypeScript can't correlate the
  // narrowed `msg` with the entry it selects — hence the two casts here.
  const spec = PEER_MIRRORS[msg.type];
  const payload = (spec.wire as (m: MirrorMessage) => Record<string, unknown>)(msg);
  Object.assign(conn.peer, (spec.patch as (p: unknown) => Partial<Peer>)(payload));

  // Built from the clamped payload rather than spread from `msg`: a client can
  // put anything on the parsed object, and this is a room-wide fan-out.
  broadcast(conn.room, { ...payload, type: msg.type, from: conn.peer.id } as ServerMessage, conn.peer.id);

  if (spec.scope === 'room') return;

  const pMap = spacePresence.get(conn.space);
  if (!pMap) return;

  if (spec.scope === 'space-full') {
    // The room broadcast above only reaches this room; space members elsewhere
    // need the updated Peer too.
    const p = pMap.get(conn.peer.userId);
    if (p) broadcastSpace(conn.space, { type: 'space-peer-update', presence: p }, conn);
    return;
  }

  // conn.peer is the presence record, so the roster stays authoritative for
  // later full syncs even though this broadcast is a delta. The message comes
  // from the table rather than being written here: with it inlined, a second row
  // switched to 'space-delta' would have fanned out the first one's fields and
  // typechecked cleanly.
  if (spec.delta && pMap.has(conn.peer.userId)) {
    broadcastSpace(conn.space, spec.delta(conn.peer.userId, conn.peer), conn);
  }
}

/**
 * `userId` is stamped from the connection, never read off the wire — the same
 * rule as `from`, and the only trustworthy way for a receiver to attribute a
 * message, since session ids are reminted on every reconnect.
 *
 * An absent or unusable `mid` is MINTED rather than dropped: the field is
 * attacker-controlled like the rest of the payload, and a message the room
 * cannot reply to is worse than one with a server-chosen id. A reaction is a
 * floating particle, not a log entry, so it never carries a reply target or an
 * image however the sender asked.
 *
 * `image` is metadata only — the bytes are pulled peer-to-peer over
 * chat-image-fetch-*, so an image post stays as cheap to relay as a text line.
 *
 * Chat and reactions share this message but are separate room features, so a
 * room can have either switched off without the other.
 */
export function handleChat(
  conn: Connection,
  text: string,
  reaction: unknown,
  mid: unknown,
  replyTo: unknown,
  image: unknown,
): void {
  const isReaction = reaction === true;
  if (isRoomFeatureOff(conn, isReaction ? 'reactions' : 'chat')) return;
  const trimmed = clampString(text, CHAT_MAX_LEN);
  const safeImage = isReaction ? null : sanitizeChatImage(image);
  // An image-only post has no text, so emptiness alone is no longer a drop.
  if (!trimmed && !safeImage) return;
  broadcast(
    conn.room,
    {
      type: 'chat',
      from: conn.peer.id,
      userId: conn.peer.userId,
      text: trimmed,
      // Spreads, not a `false` or `?? undefined`: this is the hottest message in
      // the protocol and `broadcast` serializes once, so a text line's envelope
      // stays byte-identical to what a pre-image build sent.
      ...(isReaction ? { reaction: true } : {}),
      mid: sanitizeChatId(mid) ?? randomUUID(),
      replyTo: isReaction ? undefined : sanitizeChatId(replyTo),
      ...(safeImage ? { image: safeImage } : {}),
    },
    conn.peer.id,
  );
}
