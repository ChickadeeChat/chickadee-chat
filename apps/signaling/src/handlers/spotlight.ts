import type { PeerId, RoomId } from '@chickadee/shared';
import { broadcast, send, spotlights, type Connection } from '../state';
import { evaluateSpotlightClaim } from '../logic';

/**
 * Grants if the slot is free, already held by this peer, or `force`. On grant,
 * broadcasts to the whole room INCLUDING the claimant, so it confirms; a blocked
 * non-force claim gets `spotlight-busy` so the client can offer take-over.
 */
export function handleClaimSpotlight(conn: Connection, kind: 'screen' | 'camera', force: boolean): void {
  const roomId = conn.room;
  if (!roomId) return;
  const decision = evaluateSpotlightClaim(spotlights.get(roomId), conn.peer.id, force);
  if (!decision.grant) {
    send(conn.socket, { type: 'spotlight-busy', holderId: decision.busyHolderId });
    return;
  }
  spotlights.set(roomId, { holderId: conn.peer.id, kind });
  broadcast(roomId, { type: 'spotlight-state', holderId: conn.peer.id, kind });
}

export function handleReleaseSpotlight(conn: Connection): void {
  const roomId = conn.room;
  if (!roomId) return;
  if (spotlights.get(roomId)?.holderId === conn.peer.id) {
    spotlights.delete(roomId);
    broadcast(roomId, { type: 'spotlight-state', holderId: null, kind: null });
  }
}

/** Called wherever a peer exits a room (leave/disconnect). */
export function clearSpotlightIfHeld(roomId: RoomId | null, peerId: PeerId): void {
  if (!roomId) return;
  if (spotlights.get(roomId)?.holderId === peerId) {
    spotlights.delete(roomId);
    broadcast(roomId, { type: 'spotlight-state', holderId: null, kind: null });
  }
}
