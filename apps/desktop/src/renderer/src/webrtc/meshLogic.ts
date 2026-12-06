/**
 * Pure decision logic for the peer mesh, lifted out of usePeerMesh so it can be
 * unit-tested without WebRTC/DOM. These functions take plain values (ids,
 * booleans): the imperative hook keeps the MediaStream objects and refs.
 */

import { CARRY_CAP, REHOME_CAP, type Peer, type PeerId } from '@chickadee/shared';

/** How long a carried peer keeps its tile; longer than one full reconnect walk. */
export const REHOME_GRACE_MS = 90_000;
/** How long an announced mover's link waits for us to follow it; above the 8 s deadline of our own fail-back probe. */
export const REHOME_FOLLOW_MS = 10_000;

export interface RehomeLink {
  id: PeerId;
  userId: string;
  caps: readonly string[];
  connected: boolean;
}

/**
 * Which links survive a signaling host change. `keep` pairs a link's id with the id its peer now
 * has; `carry` lists links whose peer has not arrived yet. Every other link is closed by the caller.
 * A peer back under its UNCHANGED id stayed on a live server and saw our `peer-left`: it kept its half only
 * when that server marks a drop (`carried`, the welcome's `carry`) and it lists `carry`, else the pair rebuilds.
 */
export function planRehome(
  links: readonly RehomeLink[],
  peers: readonly Pick<Peer, 'id' | 'userId' | 'caps'>[],
  carried = false,
): { keep: [PeerId, PeerId][]; carry: PeerId[] } {
  const keep: [PeerId, PeerId][] = [];
  const carry: PeerId[] = [];
  for (const link of links) {
    if (!link.connected || !link.caps.includes(REHOME_CAP)) continue;
    const peer = peers.find((p) => p.userId === link.userId);
    if (!peer) carry.push(link.id);
    else if (peer.id === link.id ? carried && peer.caps.includes(CARRY_CAP) : peer.caps.includes(REHOME_CAP)) keep.push([link.id, peer.id]);
  }
  return { keep, carry };
}

/**
 * How long a link outlives its peer's `peer-left`, in ms; 0 closes it. A peer that just announced `rehome` is moving the
 * call, not leaving it, but any member can announce one: its link is carried only while a host above ours exists to follow
 * it to, and only until we follow, which the fresh welcome carries on; one we do not follow is closed by the health tick, so
 * a kick or ban cannot be outlasted. A dropped peer's socket is reconnecting, and it keeps its half on coming back; the
 * server never marks a kick or ban so.
 */
export function carryOnLeave(
  leaver: { caps: readonly string[]; connected: boolean; announcedAt?: number; dropped: boolean },
  usingFallback: boolean,
  now: number,
): number {
  if (!leaver.connected) return 0;
  const moving = leaver.announcedAt !== undefined && now - leaver.announcedAt < REHOME_FOLLOW_MS && usingFallback;
  if (moving && leaver.caps.includes(REHOME_CAP)) return REHOME_FOLLOW_MS;
  return leaver.dropped && leaver.caps.includes(CARRY_CAP) ? REHOME_GRACE_MS : 0;
}

/**
 * What a viewer wants from us, derived from their opt-in state against our own
 * userId: screen audio while they're subscribed to us; video while subscribed
 * AND rendering (not docked). Camera + screen video move together.
 */
export function deriveWants(
  subscriptions: string[] | undefined,
  wantsVideo: boolean,
  localUserId: string,
): { video: boolean; screenAudio: boolean } {
  const subscribed = !!subscriptions && subscriptions.includes(localUserId);
  return { screenAudio: subscribed, video: subscribed && wantsVideo };
}

/** Names of the peers `deriveWants` sends video to; a docked subscriber gets none. */
export function stageWatcherNames(
  peers: readonly { displayName: string; videoSubscriptions?: string[]; wantsVideo: boolean }[],
  localUserId: string,
): string[] {
  return peers
    .filter((p) => deriveWants(p.videoSubscriptions, p.wantsVideo, localUserId).video)
    .map((p) => p.displayName);
}

/**
 * Sort a peer's received stream ids into camera vs screen slots, matching the
 * screen by the id the peer announced (via screen-state / welcome). Non-screen
 * ids fall to camera; if several arrive, the last one wins (preserving the
 * original Map-iteration assignment order). `screenId` undefined = no screen.
 */
export function classifyPeerStreams(
  streamIds: string[],
  screenId: string | undefined,
): { cameraStreamId: string | null; screenStreamId: string | null } {
  let cameraStreamId: string | null = null;
  let screenStreamId: string | null = null;
  for (const id of streamIds) {
    if (screenId && id === screenId) screenStreamId = id;
    else cameraStreamId = id;
  }
  return { cameraStreamId, screenStreamId };
}
