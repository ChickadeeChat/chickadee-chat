import { useMemo } from 'react';
import { appearsOnline, sameFields } from '../lib/presence';
import { store } from '../lib/settings';
import { personActions, type PersonActions, type PersonReach } from '../lib/personActions';
import { useActiveSpace } from './useRoomAuthority';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';

/** What the user menu may offer for one person, read by primitive slices so a speaking edge re-renders nothing. */
export function usePersonActions(userId: string, { whisperable, browsable, linkable }: PersonReach): PersonActions {
  const { isOwner, ownerId } = useActiveSpace();
  const isModerator = usePresence((s) => s.selfId != null && s.moderatorId === s.selfId);
  const currentRoomId = useCurrentRoom();
  const entry = usePresence((s) => {
    const p = s.spacePresence.find((q) => q.peer.userId === userId && q.leftAt === undefined);
    return p ? { shown: appearsOnline(p, currentRoomId), roomId: p.roomId } : null;
  }, sameFields);
  const [incomingFiles] = useSetting('incomingFiles');
  const [sharing] = useSetting('sharedFolderEnabled');
  const self = userId === store.getUserId();
  return useMemo(
    () =>
      personActions({
        self,
        shown: !!entry?.shown,
        roomId: entry?.roomId ?? null,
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
    [self, entry?.shown, entry?.roomId, currentRoomId, isOwner, isModerator, ownerId, userId, whisperable, browsable, linkable, incomingFiles, sharing],
  );
}
