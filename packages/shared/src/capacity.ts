/**
 * Rooms are uniformly 'hybrid' and 8-capped — the full mesh is protected by the
 * asymmetric-quality "one stage stream + thumbnails" model (see the desktop's
 * encodingParams.ts), not by a low headcount.
 */

export const MAX_PEERS_HYBRID = 8;

/** A viewer can't watch more senders than a full room holds. */
export const MAX_SINK_SUBSCRIPTIONS = MAX_PEERS_HYBRID;
