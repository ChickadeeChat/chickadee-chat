import { useMemo } from 'react';
import { appearsOnline, sameFields } from '../lib/presence';
import { store } from '../lib/settings';
import { personActions, type PersonActions } from '../lib/personActions';
import { linkVerdict, useWhisperReachVersion, whisperReach } from '../lib/spaceCipher';
import { useActiveSpace } from './useRoomAuthority';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';

/** What the user menu may offer for one person, read by primitive slices so a speaking edge re-renders nothing. */
export function usePersonActions(userId: string, browsable: boolean): PersonActions {
  const { isOwner, ownerId } = useActiveSpace();
  const isModerator = usePresence((s) => s.selfId != null && s.moderatorId === s.selfId);
  const currentRoomId = useCurrentRoom();
  const entry = usePresence((s) => {
    const p = s.spacePresence.find((q) => q.peer.userId === userId && q.leftAt === undefined);
    return p ? { shown: appearsOnline(p, currentRoomId, s.statuses), roomId: p.roomId, whispersOff: !!p.peer.whispersOff } : null;
  }, sameFields);
  const reachVersion = useWhisperReachVersion();
  // Re-read on `reachVersion` and when presence changes; the boolean keeps a speaking edge from re-rendering.
  const linkable = usePresence((s) => s.spacePresence.some((p) => p.peer.userId === userId && p.leftAt === undefined && linkVerdict(p.peer) === 'allow'));
  const [chatEnabled] = useSetting('chatEnabled');
  const [whispersEnabled] = useSetting('whispersEnabled');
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
        whisperable: chatEnabled && whispersEnabled && whisperReach(userId).reachable,
        browsable,
        linkable,
        acceptsFiles: incomingFiles !== 'nobody',
        sharing,
      }),
    // `reachVersion` and `entry.whispersOff` are not read below: `whisperReach` reads the verdicts the one versions and the whispers-off flip the other, which moves no verdict.
    [self, entry?.shown, entry?.roomId, currentRoomId, isOwner, isModerator, ownerId, userId, chatEnabled, whispersEnabled, browsable, linkable, incomingFiles, sharing, reachVersion, entry?.whispersOff],
  );
}
