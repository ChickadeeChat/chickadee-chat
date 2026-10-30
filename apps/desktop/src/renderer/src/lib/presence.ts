import type { Peer, SpacePresence, StatusBody } from '@chickadee/shared';
import { INITIAL } from '../hooks/presenceReducer';
import type { SignalingState } from '../hooks/useSignaling';

/**
 * Presence: what this client last heard from the server about everyone else.
 * useSignaling is the only writer, but for `statuses`, which lib/spaceCipher.ts opens from it. Render code reads a slice through
 * `usePresence`; handlers and timers read the latest through `readPresence`.
 */
let state: SignalingState = INITIAL;
const listeners = new Set<() => void>();

/** The same object until the next write, so it can be a useSyncExternalStore snapshot. */
export function readPresence(): SignalingState {
  return state;
}

export function subscribePresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writePresence(next: SignalingState | ((prev: SignalingState) => SignalingState)): void {
  const value = typeof next === 'function' ? next(state) : next;
  if (value === state) return;
  state = value;
  for (const listener of listeners) listener();
}

/** Module state outlives a test, so a test that touches presence starts from here. */
export function resetPresence(): void {
  writePresence(INITIAL);
}

/** Bound to the userId as the box's AAD is, so a box the server copied onto another member never reads as theirs. */
export const statusKey = (peer: Pick<Peer, 'userId' | 'statusBox'>): string => `${peer.userId}\n${peer.statusBox}`;

/** What a member's status box opened to; null while it opens, and when it does not open under our Space key. */
export const statusOf = (statuses: SignalingState['statuses'], peer: Pick<Peer, 'userId' | 'statusBox'>): StatusBody | null =>
  (peer.statusBox && statuses.get(statusKey(peer))) || null;

/**
 * Reach-in and display only; delivery, serving and in-room moderation test `leftAt` alone, since an invisible member still takes part.
 * An invisible member still shows to their own room, which the mesh shows them to anyway. A status we cannot read
 * counts as Invisible, so one still opening never shows an Invisible member online.
 */
export const appearsOnline = (p: SpacePresence, currentRoomId: string | null, statuses: SignalingState['statuses']): boolean =>
  p.leftAt === undefined && ((statusOf(statuses, p.peer)?.status ?? 'invisible') !== 'invisible' || (currentRoomId !== null && p.roomId === currentRoomId));

/** Room occupancy without us: the other members whose presence names the room, Invisible ones included. */
export const othersInRoom = (spacePresence: readonly SpacePresence[], selfUserId: string | undefined, roomId: string): number =>
  spacePresence.filter((p) => p.peer.userId !== selfUserId && p.roomId === roomId).length;

export interface PresenceMember {
  id: string;
  userId: string;
}

/** Who is in the room, which a speaking edge never changes. Pair it with `sameMembers`. */
export const selectMembers = (s: SignalingState): PresenceMember[] => s.peers.map(({ id, userId }) => ({ id, userId }));

export const sameMembers = (a: readonly PresenceMember[], b: readonly PresenceMember[]): boolean =>
  a.length === b.length && a.every((m, i) => m.id === b[i].id && m.userId === b[i].userId);

export const samePresenceList = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

/** Both null, or flat objects holding the same values under the same keys. */
export function sameFields<T extends object>(a: T | null, b: T | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}
