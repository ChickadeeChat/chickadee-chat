import type { Room } from './protocol';

/**
 * Rooms are uniformly 'hybrid' and 8-capped: the full mesh is protected by the
 * asymmetric-quality "one stage stream + thumbnails" model (see the desktop's
 * encodingParams.ts), not by a low headcount. A room may still ask for fewer
 * people through its user limit; that is policy, never a mesh bound.
 */

export const MAX_PEERS_HYBRID = 8;

/**
 * Entries a Space's roster (`space-presence`) lists, offline members included: a client parses no more, and a server's
 * env-raised member and identity caps stop here, so a hostile server cannot hand a client an unbounded list.
 */
export const MAX_SPACE_ROSTER = 1000;

/** A viewer can't watch more senders than a full room holds. */
export const MAX_SINK_SUBSCRIPTIONS = MAX_PEERS_HYBRID;

export const MIN_ROOM_USER_LIMIT = 2;

/** Anything but a whole number below the mesh cap means "no limit", so a malformed wire value can't shut a room. */
export function clampRoomUserLimit(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_ROOM_USER_LIMIT && value < MAX_PEERS_HYBRID
    ? value
    : undefined;
}

/** How many people a room admits. The server gate and every client read this, so they cannot disagree. */
export function roomCapacity(room: Pick<Room, 'userLimit'> | undefined): number {
  return clampRoomUserLimit(room?.userLimit) ?? MAX_PEERS_HYBRID;
}
