import { useMemo } from 'react';
import { store } from '../lib/settings';
import { personActions, type PersonActions } from '../lib/personActions';
import { useWhisperReachVersion, whisperReach } from '../lib/spaceCipher';
import { useActiveSpace } from './useRoomAuthority';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';

/** What the user menu may offer for one person, read by primitive slices so a speaking edge re-renders nothing. */
export function usePersonActions(userId: string, browsable: boolean): PersonActions {
  const { isOwner, ownerId } = useActiveSpace();
  const isModerator = usePresence((s) => s.selfId != null && s.moderatorId === s.selfId);
  const online = usePresence((s) => s.spacePresence.some((p) => p.peer.userId === userId && p.leftAt === undefined));
  const invisible = usePresence((s) => s.spacePresence.some((p) => p.peer.userId === userId && p.leftAt === undefined && p.peer.status === 'invisible'));
  const roomId = usePresence((s) => s.spacePresence.find((p) => p.peer.userId === userId && p.leftAt === undefined)?.roomId ?? null);
  const currentRoomId = useCurrentRoom();
  const [chatEnabled] = useSetting('chatEnabled');
  const [incomingFiles] = useSetting('incomingFiles');
  const [sharing] = useSetting('sharedFolderEnabled');
  const reachVersion = useWhisperReachVersion();
  const self = userId === store.getUserId();
  return useMemo(
    () =>
      personActions({
        self,
        online,
        invisible,
        roomId,
        currentRoomId,
        isOwner,
        isModerator,
        targetIsOwner: ownerId === userId,
        whisperable: chatEnabled && whisperReach(userId).reachable,
        browsable,
        acceptsFiles: incomingFiles !== 'nobody',
        sharing,
      }),
    // `reachVersion` is not read below: `whisperReach` reads the verdicts it versions.
    [self, online, invisible, roomId, currentRoomId, isOwner, isModerator, ownerId, userId, chatEnabled, browsable, incomingFiles, sharing, reachVersion],
  );
}
