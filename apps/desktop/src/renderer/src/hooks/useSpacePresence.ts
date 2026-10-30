import { useMemo } from 'react';
import type { PresenceStatus, Room, SpacePresence } from '@chickadee/shared';
import { usePresence } from './usePresence';
import { resolveAccentColor } from '../lib/userColors';
import { initialOf } from '../lib/initialOf';
import { store } from '../lib/settings';
import { appearsOnline, statusOf } from '../lib/presence';
import type { SignalingState } from './useSignaling';
import { useCurrentRoom } from './useCurrentRoom';

export interface SpaceUser {
  id: string; // The peer's stable userId
  name: string;
  initial: string;
  color: string;
  status: PresenceStatus | 'offline';
  where: string;
  roomId?: string;
  /** Custom avatar data URL, if the peer has shared one. */
  avatarUrl?: string;
  /**
   * The peer's custom status, FLATTENED into two primitives rather than kept as
   * a `CustomStatus` object. This hook rebuilds every SpaceUser whenever Space
   * presence changes, so `FriendRow`'s hand-written memo comparator can only
   * skip on by-value compares: an object field would differ by identity every
   * time and silently destroy the memoization that keeps the USERS list off the
   * hot path.
   */
  statusEmoji: string;
  statusText: string;
}

export function useSpacePresence(rooms: Room[]): SpaceUser[] {
  const spacePresence = usePresence((s) => s.spacePresence);
  const statuses = usePresence((s) => s.statuses);
  const currentRoomId = useCurrentRoom();
  return useMemo(() => spaceUsers(spacePresence, statuses, rooms, currentRoomId), [spacePresence, statuses, rooms, currentRoomId]);
}

export function spaceUsers(
  spacePresence: readonly SpacePresence[],
  statuses: SignalingState['statuses'],
  rooms: Room[],
  currentRoomId: string | null,
): SpaceUser[] {
  const selfId = store.getUserId();
  const users = spacePresence.map((p): SpaceUser => {
    const isOffline = p.leftAt !== undefined;
    // roomId stays: the room still counts and shows them, only the USERS row reads Offline
    const hidden = !isOffline && p.peer.userId !== selfId && !appearsOnline(p, currentRoomId, statuses);
    const opened = statusOf(statuses, p.peer);
    let where = '';
    if (p.roomId && !hidden) {
      const room = rooms.find((r) => r.id === p.roomId);
      where = room ? `in ${room.label}` : 'in a room';
    }

    return {
      id: p.peer.userId,
      name: p.peer.displayName,
      initial: initialOf(p.peer.displayName),
      color: resolveAccentColor(p.peer.accentColor, p.peer.userId),
      status: isOffline || hidden ? 'offline' : (opened?.status ?? 'online'),
      where,
      roomId: p.roomId ?? undefined,
      avatarUrl: p.peer.avatarDataUrl ?? undefined,
      statusEmoji: opened?.customStatus?.emoji ?? '',
      statusText: opened?.customStatus?.text ?? '',
    };
  });

  // Sort: Online first (alphabetical), then offline (alphabetical)
  users.sort((a, b) => {
    if (a.status === 'offline' && b.status !== 'offline') return 1;
    if (a.status !== 'offline' && b.status === 'offline') return -1;
    return a.name.localeCompare(b.name);
  });

  return users;
}
