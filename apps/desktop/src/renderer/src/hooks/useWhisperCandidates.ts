import { useMemo } from 'react';
import { resolveAccentColor } from '../lib/userColors';
import { useWhisperReachVersion, whisperReach, type WhisperUnreachable } from '../lib/spaceCipher';
import { statusOf } from '../lib/presence';
import { usePresence } from './usePresence';
import type { SignalingState } from './useSignaling';

export interface WhisperCandidate {
  userId: string;
  name: string;
  color: string;
  /** In your room; nobody is while you are in the lobby. */
  inRoom: boolean;
  reachable: boolean;
  /** Why a person cannot be whispered; set exactly when `reachable` is false. */
  unreachableReason?: WhisperUnreachable;
}

type Row = [userId: string, name: string, color: string, roomId: string | null, gone: boolean, chatOff: boolean, whisperKey: string];

// A primitive key, so a status flip or a speaking edge leaves every reader alone.
const selectKey = (s: SignalingState): string =>
  JSON.stringify(
    s.spacePresence.map((p): Row => [
      p.peer.userId,
      p.peer.displayName,
      resolveAccentColor(p.peer.accentColor, p.peer.userId),
      p.roomId ?? null,
      p.leftAt !== undefined || (statusOf(s.statuses, p.peer)?.status ?? 'invisible') === 'invisible',
      !!p.peer.whispersOff,
      p.peer.whisperKey,
    ]),
  );

/** Everyone in the Space but you, with who is in your room first, then by name. */
export function useWhisperCandidates(currentRoomId: string | null, selfUserId: string): WhisperCandidate[] {
  const key = usePresence(selectKey);
  const verified = useWhisperReachVersion();
  return useMemo(
    () =>
      (JSON.parse(key) as Row[])
        .filter((r) => r[0] !== selfUserId)
        .map(([userId, name, color, roomId]): WhisperCandidate => {
          const reach = whisperReach(userId);
          const reason = reach.reachable ? undefined : reach.reason;
          return {
            userId,
            name,
            color,
            inRoom: currentRoomId !== null && reason !== 'Offline' && roomId === currentRoomId,
            reachable: !reason,
            ...(reason ? { unreachableReason: reason } : {}),
          };
        })
        .sort((a, b) => Number(b.inRoom) - Number(a.inRoom) || a.name.localeCompare(b.name)),
    // `verified` is not read below: `whisperReach` reads the verdicts it versions.
    [key, verified, currentRoomId, selfUserId],
  );
}
