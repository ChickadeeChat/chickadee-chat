import { useSetting } from '../hooks/useSetting';
import { usePresence } from '../hooks/usePresence';
import type { SignalingState } from '../hooks/useSignaling';
import { store } from './settings';

export type Role = 'owner' | 'moderator' | null;

/** The owner outranks the moderator slot, as on the server. */
export function roleOf(userId: string, ownerUserId: string | null, moderatorUserId: string | null): Role {
  if (!userId) return null;
  if (userId === ownerUserId) return 'owner';
  return userId === moderatorUserId ? 'moderator' : null;
}

/** The room moderator's userId; the server names them by session id, which is ours when we hold the slot. */
export function selectModeratorUserId(s: SignalingState, selfUserId: string): string | null {
  if (s.moderatorId == null) return null;
  if (s.moderatorId === s.selfId) return selfUserId;
  return s.peers.find((p) => p.id === s.moderatorId)?.userId ?? null;
}

/** The active Space's owner, from its record. */
export function useOwnerUserId(): string | null {
  const [spaceId] = useSetting('activeSpaceId');
  const [ownerId] = useSetting('spaces', (spaces) => spaces.find((s) => s.id === spaceId)?.ownerId ?? null);
  return ownerId;
}

/** A person's crown; re-renders its reader only when that person's own role changes. */
export function useRole(userId: string): Role {
  const ownerUserId = useOwnerUserId();
  const selfUserId = store.getUserId();
  return usePresence((s) => roleOf(userId, ownerUserId, selectModeratorUserId(s, selfUserId)));
}
