import { PEER_MIRRORS, spaceDelta, type ClientMessage, type Peer, type PeerMirrorType, type ServerMessage } from '@chickadee/shared';
import { SPACE_MIRROR_RATE_LIMIT, SPACE_MIRROR_RATE_WINDOW_MS } from '../config';
import { broadcast, broadcastSpace, deferPastLimit, presenceOf, type Connection } from '../state';

type MirrorMessage = Extract<ClientMessage, { type: PeerMirrorType }>;

/**
 * The whole per-peer mirror path: record on `conn.peer`, relay to the room, and
 * fan out space-wide if the mirror's scope says so. Which field it writes and
 * how far it reaches are read from PEER_MIRRORS, so the renderer's reducer and
 * this handler can't drift apart.
 */
export function applyPeerMirror(conn: Connection, msg: MirrorMessage): void {
  // PEER_MIRRORS is keyed by message type, so TypeScript can't correlate the
  // narrowed `msg` with the entry it selects: hence the two casts here.
  const spec = PEER_MIRRORS[msg.type];
  Object.assign(conn.peer, (spec.patch as (p: MirrorMessage) => Partial<Peer>)(msg));

  // A spread relays nothing extra: parse built `msg` fresh through the mirror's `wire`.
  broadcast(conn.room, { ...msg, from: conn.peer.id } as ServerMessage, conn.peer.id);

  if (spec.scope === 'room') return;

  const p = presenceOf(conn.space, conn.peer.userId);
  if (!p) return;

  const now = (): void => {
    if (spec.scope === 'space-full') {
      // The room broadcast above only reaches this room; space members elsewhere
      // need the updated Peer too.
      broadcastSpace(conn.space, { type: 'space-peer-update', presence: p }, conn);
      return;
    }
    // conn.peer is the presence record, so the roster stays authoritative for
    // later full syncs even though this broadcast is a delta. The message is built
    // from the row's own `delta` type: written here, a second row switched to
    // 'space-delta' would have fanned out the first one's fields and typechecked cleanly.
    const delta = spaceDelta(msg, conn.peer.userId);
    if (delta) broadcastSpace(conn.space, delta, conn);
  };
  // The whole presence covers every deferred change, delta or full, so one catch-up is enough.
  const later = (): void => {
    const presence = presenceOf(conn.space, conn.peer.userId);
    if (presence) broadcastSpace(conn.space, { type: 'space-peer-update', presence }, conn);
  };
  deferPastLimit((conn.spaceMirrors ??= {}), conn, SPACE_MIRROR_RATE_LIMIT, SPACE_MIRROR_RATE_WINDOW_MS, now, later);
}
