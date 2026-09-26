import { useMemo } from 'react';
import type { PresenceStatus, Room, SpacePresence } from '@chickadee/shared';
import { usePresence } from './usePresence';
import { resolveAccentColor } from '../lib/userColors';
import { resolveCustomStatus } from '../lib/customStatus';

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
   * skip on by-value compares — an object field would differ by identity every
   * time and silently destroy the memoization that keeps the USERS list off the
   * hot path.
   */
  statusEmoji: string;
  statusText: string;
}

export function useSpacePresence(rooms: Room[]): SpaceUser[] {
  const spacePresence = usePresence((s) => s.spacePresence);
  return useMemo(() => spaceUsers(spacePresence, rooms), [spacePresence, rooms]);
}

function spaceUsers(spacePresence: readonly SpacePresence[], rooms: Room[]): SpaceUser[] {
  const users = spacePresence.map((p): SpaceUser => {
    const isOffline = p.leftAt !== undefined;
    let where = '';
    if (p.roomId) {
      const room = rooms.find((r) => r.id === p.roomId);
      where = room ? `in ${room.label}` : 'in a room';
    }

    // Re-validated here for the same reason the accent color is: a Space may
    // point at ANY signaling URL, so peer-supplied wire data is never trusted
    // just because a server saw it first.
    const customStatus = resolveCustomStatus(p.peer.customStatus);

    return {
      id: p.peer.userId,
      name: p.peer.displayName,
      initial: p.peer.displayName.trim().charAt(0).toUpperCase() || '?',
      // resolveAccentColor, not the inline `||` fallback it used to duplicate:
      // that skipped the re-validation the helper now does.
      color: resolveAccentColor(p.peer.accentColor, p.peer.userId),
      status: isOffline ? 'offline' : p.peer.status,
      where,
      roomId: p.roomId ?? undefined,
      avatarUrl: p.peer.avatarDataUrl ?? undefined,
      statusEmoji: customStatus?.emoji ?? '',
      statusText: customStatus?.text ?? '',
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
