/**
 * Rooms are uniformly 'hybrid' and 8-capped — the full mesh is protected by the
 * asymmetric-quality "one stage stream + thumbnails" model (see the desktop's
 * encodingParams.ts), not by a low headcount.
 */

/** Legacy, kept for back-compat; equals the hybrid cap. */
export const MAX_PEERS_VOICE = 8;

export const MAX_PEERS_HYBRID = 8;

/** A viewer can't watch more senders than a full room holds. */
export const MAX_SINK_SUBSCRIPTIONS = MAX_PEERS_HYBRID;

/** 'voice'/'video' are legacy values that migrate to 'hybrid'. */
export type RoomType = 'voice' | 'video' | 'hybrid';

export const ROOM_CAPACITY: Record<RoomType, number> = {
  video: MAX_PEERS_HYBRID,
  voice: MAX_PEERS_HYBRID,
  hybrid: MAX_PEERS_HYBRID,
};

/** Uniformly 8 regardless of the (possibly legacy) type — hence the ignored parameter. */
export function capacityForType(_type: RoomType | undefined): number {
  return MAX_PEERS_HYBRID;
}

/**
 * Applied server-side only (`sanitizeRoomList` wire sanitization), since clients
 * on old builds may still send 'voice'/'video'. Local persistence never migrates.
 */
export function normalizeRoomType(_type: RoomType | undefined): RoomType {
  return 'hybrid';
}
