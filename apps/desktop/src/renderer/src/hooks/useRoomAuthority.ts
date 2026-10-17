import { useMemo } from 'react';
import { othersInRoom } from '../lib/presence';
import { store } from '../lib/settings';
import { roomAuthority, type RoomAuthority } from '../lib/rooms';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { useSetting } from './useSetting';

// Presence is read through primitive selectors only, so a speaking edge or
// another room's membership re-renders nothing here.
export function useActiveSpace() {
  const [spaces] = useSetting('spaces');
  const [activeSpaceId] = useSetting('activeSpaceId');
  const space = spaces.find((s) => s.id === activeSpaceId);
  const userId = store.getUserId();
  return { rooms: space?.rooms, userId, ownerId: space?.ownerId, isOwner: !!userId && space?.ownerId === userId };
}

export function useRoomAuthority(roomId: string): RoomAuthority {
  const { rooms, userId, isOwner } = useActiveSpace();
  const isModerator = usePresence((s) => s.selfId != null && s.moderatorId === s.selfId);
  const connected = usePresence((s) => s.status === 'connected');
  const currentRoomId = useCurrentRoom();
  const occupants = usePresence((s) => othersInRoom(s.spacePresence, userId, roomId));
  const locked = usePresence((s) => s.lockedRooms.includes(roomId));
  const room = rooms?.find((r) => r.id === roomId);
  return useMemo(
    () => roomAuthority(roomId, { room, userId, isOwner, isModerator, connected, currentRoomId, othersInRoom: occupants, locked }),
    [roomId, room, userId, isOwner, isModerator, connected, currentRoomId, occupants, locked],
  );
}

export function useMayReorderRooms(): boolean {
  const { isOwner } = useActiveSpace();
  return usePresence((s) => s.status === 'connected') && isOwner;
}
