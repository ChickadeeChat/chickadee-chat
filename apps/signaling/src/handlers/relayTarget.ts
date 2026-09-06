import { MAX_ID_LEN, clampString } from '@chickadee/shared';
import { spaceConnections, type Connection } from '../state';

/**
 * The clamp-and-resolve preamble every directed relay shares. SPACE-scoped,
 * unlike the room-scoped `relay()` in room.ts: the target is looked up across
 * the whole space so a transfer can reach a peer in another room (the USERS
 * list is space-wide). A bad id, a self-address or an unknown target is a
 * silent no-op, matching `relay()` — the sender's own timeout is its feedback.
 */
export function resolveRelayTarget(
  conn: Connection,
  to: unknown,
  id: unknown,
): { target: Connection; id: string } | null {
  const safeTo = clampString(to, MAX_ID_LEN);
  const safeId = clampString(id, MAX_ID_LEN);
  if (!safeTo || !safeId || safeTo === conn.peer.id) return null;
  const target = spaceConnections.get(conn.space)?.get(safeTo);
  return target ? { target, id: safeId } : null;
}
