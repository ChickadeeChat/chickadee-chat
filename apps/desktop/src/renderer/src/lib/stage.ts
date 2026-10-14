export type StageKind = 'screen' | 'camera';

/** stream: render it; watch: offer Watch; waiting: subscribed, its media has not arrived. */
export type StageShow = 'stream' | 'watch' | 'waiting';

export interface StageView {
  self: boolean;
  peerId: string | null;
  userId: string | null;
  kind: StageKind;
  show: StageShow;
}

/** Which of our streams holds the stage, per the server-authoritative spotlight. */
export function ownStageKind(
  spotlightHolderId: string | null,
  spotlightKind: StageKind | null,
  selfId: string | null,
): StageKind | null {
  return spotlightHolderId != null && spotlightHolderId === selfId ? spotlightKind : null;
}

/** What the room shows of the stage; null is the grid. At most ONE large tile per room. */
export function stageView(input: {
  spotlightHolderId: string | null;
  spotlightKind: StageKind | null;
  selfId: string | null;
  peers: readonly { id: string; userId: string }[];
  subscribedUserIds: readonly string[];
  local: { screen: boolean; camera: boolean };
  holderMedia: { screen: boolean; cameraVideo: boolean };
}): StageView | null {
  const { spotlightHolderId: holderId, spotlightKind: kind } = input;
  if (holderId == null || kind == null) return null;

  if (holderId === input.selfId) {
    // We stopped: the grid, never "we are streaming".
    if (!input.local[kind]) return null;
    return { self: true, peerId: null, userId: null, kind, show: 'stream' };
  }

  const peer = input.peers.find((p) => p.id === holderId);
  if (!peer) return null;
  const arrived = kind === 'screen' ? input.holderMedia.screen : input.holderMedia.cameraVideo;
  const show: StageShow = !input.subscribedUserIds.includes(peer.userId) ? 'watch' : arrived ? 'stream' : 'waiting';
  return { self: false, peerId: peer.id, userId: peer.userId, kind, show };
}
