import { useMemo } from 'react';
import { store } from '../lib/settings';
import { personActions, type PersonActions } from '../lib/personActions';
import { usePersonReach } from '../lib/personReach';
import { useActiveSpace } from './useRoomAuthority';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';

/** What the user menu may offer for one person, from `usePersonReach` and primitive slices so a speaking edge re-renders nothing. */
export function usePersonActions(userId: string): PersonActions {
  const { whisperable, browsable, linkable } = usePersonReach(userId);
  const { isOwner, ownerId } = useActiveSpace();
  const isModerator = usePresence((s) => s.selfId != null && s.moderatorId === s.selfId);
  const currentRoomId = useCurrentRoom();
  const roomId = usePresence((s) => s.spacePresence.find((q) => q.peer.userId === userId && q.leftAt === undefined)?.roomId);
  const [incomingFiles] = useSetting('incomingFiles');
  const [sharing] = useSetting('sharedFolderEnabled');
  const self = userId === store.getUserId();
  return useMemo(
    () =>
      personActions({
        self,
        online: roomId !== undefined,
        roomId: roomId ?? null,
        currentRoomId,
        isOwner,
        isModerator,
        targetIsOwner: ownerId === userId,
        whisperable,
        browsable,
        linkable,
        acceptsFiles: incomingFiles !== 'nobody',
        sharing,
      }),
    [self, roomId, currentRoomId, isOwner, isModerator, ownerId, userId, whisperable, browsable, linkable, incomingFiles, sharing],
  );
}
