import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { canManageRoom, canModerate, type ModAction, type NonMirrorMessage, type Room } from '@chickadee/shared';
import { useAutoClearError } from './useAutoClearError';
import type { UserMenuTarget } from '../components/UserContextMenu';

interface ModerationPeer {
  id: string;
  userId: string;
}

export interface ModerationActionsArgs {
  spaceOwnerId: string | null;
  userId: string;
  selfId: string | null;
  moderatorId: string | null;
  peers: readonly ModerationPeer[];
  send: (message: NonMirrorMessage) => void;
}

export interface ModerationActions {
  ownerUserId: string | null;
  amOwner: boolean;
  amModerator: boolean;
  moderatorUserId: string | null;
  modNotice: string | null;
  setModNotice: (msg: string | null) => void;
  userMenu: UserMenuTarget | null;
  setUserMenu: Dispatch<SetStateAction<UserMenuTarget | null>>;
  openUserMenu: (targetUserId: string, name: string, x: number, y: number) => void;
  kickFromRoom: (targetUserId: string) => void;
  kickFromSpace: (targetUserId: string) => void;
  banUser: (targetUserId: string) => void;
  unbanUser: (targetUserId: string) => void;
  toggleRoomLock: (roomId: string, locked: boolean) => void;
  /** Server-side, room-scoped and ephemeral — unrelated to the local soundboardMutedUsers list. */
  toggleSoundboardMute: (targetUserId: string, muted: boolean) => void;
  toggleSpaceLock: (locked: boolean) => void;
  setSpaceSharedFoldersOff: (off: boolean) => void;
  transferOwnership: (toUserId: string) => void;
  saveSpaceFallbacks: (urls: string[]) => void;
  /**
   * The matrix the server enforces, asked with what this client sees:
   * `inMyRoom` means the target, or the room a lock names, is the room we are in.
   */
  can: (action: ModAction, subject: { userId?: string; inMyRoom: boolean }) => boolean;
  canManageRoom: (room: Room) => boolean;
}

// Owner (gold) is space-wide and persisted; moderator (silver) is the current
// room's longest-present member, known only for the room we're in (the server
// broadcasts moderator-state room-scoped, like the spotlight).
export function useModerationActions(args: ModerationActionsArgs): ModerationActions {
  const { spaceOwnerId, userId, selfId, moderatorId, peers, send } = args;

  const ownerUserId = spaceOwnerId;
  const amOwner = !!userId && ownerUserId === userId;
  const amModerator = selfId != null && moderatorId === selfId;
  const moderatorUserId = amModerator
    ? userId
    : peers.find((p) => p.id === moderatorId)?.userId ?? null;

  // Transient moderation notice (a room kick or refusal received, the one-room quota).
  const [modNotice, setModNotice] = useAutoClearError(4000);
  // Right-click moderation menu target (from a USERS row or a participant tile).
  // Inert for plain members, so unauthorized right-clicks never set state (the
  // render site re-checks the full per-target authority matrix anyway).
  const [userMenu, setUserMenu] = useState<UserMenuTarget | null>(null);
  // Opens for EVERYONE now that the menu carries a local soundboard mute, which
  // is a personal preference rather than an authority. The render site still
  // re-checks the full per-target matrix and hides every moderation item, so a
  // plain member sees only what they are actually allowed to do.
  const openUserMenu = useCallback(
    (targetUserId: string, name: string, x: number, y: number) => {
      setUserMenu({ userId: targetUserId, name, x, y });
    },
    [],
  );

  // Thin senders — authority is enforced server-side (canModerate); the UI only
  // hides what the local user isn't allowed to do.
  const kickUser = useCallback(
    (targetUserId: string, scope: 'room' | 'space') => send({ type: 'kick-user', userId: targetUserId, scope }),
    [send],
  );
  const kickFromRoom = useCallback((targetUserId: string) => kickUser(targetUserId, 'room'), [kickUser]);
  const kickFromSpace = useCallback((targetUserId: string) => kickUser(targetUserId, 'space'), [kickUser]);
  const banUser = useCallback(
    (targetUserId: string) => send({ type: 'ban-user', userId: targetUserId }),
    [send],
  );
  const unbanUser = useCallback(
    (targetUserId: string) => send({ type: 'unban-user', userId: targetUserId }),
    [send],
  );
  const toggleRoomLock = useCallback(
    (roomId: string, locked: boolean) => send({ type: 'set-room-lock', room: roomId, locked }),
    [send],
  );
  const toggleSoundboardMute = useCallback(
    (targetUserId: string, muted: boolean) => send({ type: 'set-soundboard-mute', userId: targetUserId, muted }),
    [send],
  );
  const toggleSpaceLock = useCallback(
    (locked: boolean) => send({ type: 'set-space-lock', locked }),
    [send],
  );
  const setSpaceSharedFoldersOff = useCallback(
    (off: boolean) => send({ type: 'set-space-shared-folders', off }),
    [send],
  );
  const transferOwnership = useCallback(
    (toUserId: string) => send({ type: 'transfer-ownership', toUserId }),
    [send],
  );
  const saveSpaceFallbacks = useCallback(
    (urls: string[]) => send({ type: 'set-space-fallbacks', urls }),
    [send],
  );

  const can = useCallback(
    (action: ModAction, subject: { userId?: string; inMyRoom: boolean }): boolean =>
      canModerate(action, {
        isOwner: amOwner,
        isModerator: amModerator,
        inActorRoom: subject.inMyRoom,
        targetIsOwner: subject.userId === ownerUserId,
        targetIsSelf: subject.userId === userId,
      }),
    [amOwner, amModerator, ownerUserId, userId],
  );
  const canManage = useCallback(
    (room: Room): boolean => canManageRoom(room, { isOwner: amOwner, userId }),
    [amOwner, userId],
  );

  return {
    ownerUserId,
    amOwner,
    amModerator,
    moderatorUserId,
    modNotice,
    setModNotice,
    userMenu,
    setUserMenu,
    openUserMenu,
    toggleSoundboardMute,
    kickFromRoom,
    kickFromSpace,
    banUser,
    unbanUser,
    toggleRoomLock,
    toggleSpaceLock,
    setSpaceSharedFoldersOff,
    transferOwnership,
    saveSpaceFallbacks,
    can,
    canManageRoom: canManage,
  };
}
