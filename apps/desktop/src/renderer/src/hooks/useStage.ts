import { useMemo } from 'react';
import type { PeerId } from '@chickadee/shared';
import { sameFields, sameMembers, samePresenceList, selectMembers } from '../lib/presence';
import { ownStageKind, stageView, type StageKind, type StageView } from '../lib/stage';
import { useLocalCapture } from '../lib/localCapture';
import { store } from '../lib/settings';
import { resolveAccentColor } from '../lib/userColors';
import { stageWatcherNames } from '../webrtc/meshLogic';
import { useSelfUser } from './useProfileSync';
import type { RemoteMedia } from './usePeerMesh';
import { usePresence } from './usePresence';
import { useVideoSubscriptions } from './useVideoSubscriptions';

export interface StageHolder {
  self: boolean;
  peerId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
}

export interface StageHolderState {
  /** Our stream kind on the stage, which picks the mesh's encoding. */
  myStageKind: StageKind | null;
  /** Viewers who receive our stage video. */
  watcherNames: string[];
  holder: StageHolder | null;
}

/** Who holds the stage, from presence and settings alone, so it can run before the mesh it feeds. */
export function useStageHolder(): StageHolderState {
  const selfId = usePresence((s) => s.selfId);
  const spotlightHolderId = usePresence((s) => s.spotlightHolderId);
  const spotlightKind = usePresence((s) => s.spotlightKind);
  const userId = useMemo(() => store.getUserId(), []);
  const watcherNames = usePresence((s) => stageWatcherNames(s.peers, userId), samePresenceList);
  const self = useSelfUser();
  // Field by field: the holder's whole Peer changes on each of their own speaking edges.
  const peer = usePresence((s) => {
    const p = spotlightHolderId != null && spotlightHolderId !== selfId ? s.peers.find((q) => q.id === spotlightHolderId) : undefined;
    return p
      ? { id: p.id, userId: p.userId, displayName: p.displayName, avatarDataUrl: p.avatarDataUrl ?? null, accentColor: p.accentColor }
      : null;
  }, sameFields);

  const holder = useMemo<StageHolder | null>(() => {
    if (peer) {
      return {
        self: false,
        peerId: peer.id,
        userId: peer.userId,
        name: peer.displayName,
        avatarUrl: peer.avatarDataUrl,
        color: resolveAccentColor(peer.accentColor, peer.userId),
      };
    }
    if (spotlightHolderId == null || spotlightHolderId !== selfId) return null;
    return { self: true, peerId: spotlightHolderId, userId, name: self.name, avatarUrl: self.avatarUrl, color: self.color };
  }, [peer, spotlightHolderId, selfId, userId, self.name, self.avatarUrl, self.color]);

  return { myStageKind: ownStageKind(spotlightHolderId, spotlightKind, selfId), watcherNames, holder };
}

/** What the room shows of the stage, and the stream when it shows one. */
export function useStageView(
  holder: StageHolder | null,
  remote: Record<PeerId, RemoteMedia>,
): { view: StageView | null; stream: MediaStream | null } {
  const localScreen = useLocalCapture((s) => s.screen);
  const localCamera = useLocalCapture((s) => s.camera);
  const selfId = usePresence((s) => s.selfId);
  const spotlightHolderId = usePresence((s) => s.spotlightHolderId);
  const spotlightKind = usePresence((s) => s.spotlightKind);
  const peers = usePresence(selectMembers, sameMembers);
  const subscribedUserIds = useVideoSubscriptions();

  const media = holder && !holder.self ? remote[holder.peerId] : undefined;
  const view = stageView({
    spotlightHolderId,
    spotlightKind,
    selfId,
    peers,
    subscribedUserIds,
    local: { screen: localScreen != null, camera: localCamera != null },
    holderMedia: { screen: media?.screenStream != null, cameraVideo: media?.cameraVideoId != null },
  });

  let stream: MediaStream | null = null;
  if (view?.show === 'stream') {
    stream = view.self
      ? view.kind === 'screen' ? localScreen : localCamera
      : view.kind === 'screen' ? media?.screenStream ?? null : media?.cameraStream ?? null;
  }
  return { view, stream };
}
