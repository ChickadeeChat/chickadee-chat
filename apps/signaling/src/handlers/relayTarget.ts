import type { PeerId } from '@chickadee/shared';
import { spaceConnections, type Connection } from '../state';

/**
 * The target lookup every directed relay shares. SPACE-scoped, unlike the
 * room-scoped `relay()` in room.ts: the target is looked up across the whole
 * space so a transfer can reach a peer in another room (the USERS list is
 * space-wide). A self-address or an unknown target is a silent no-op, matching
 * `relay()` — the sender's own timeout is its feedback.
 */
export function resolveSpaceTarget(conn: Connection, to: PeerId): Connection | null {
  if (to === conn.peer.id) return null;
  return spaceConnections.get(conn.space)?.get(to) ?? null;
}
