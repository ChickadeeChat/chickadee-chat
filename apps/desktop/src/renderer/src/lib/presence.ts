import { INITIAL } from '../hooks/presenceReducer';
import type { SeenSpacePresence } from './peerBoxes';
import type { SignalingState } from '../hooks/useSignaling';

/**
 * Presence: what this client last heard from the server about everyone else.
 * useSignaling is the only writer but for what members' boxes open to, which lib/spaceCipher.ts writes onto them. Render code reads a slice through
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

/**
 * Reach-in and display only; delivery, serving and in-room moderation test `leftAt` alone, since an invisible member still takes part.
 * An invisible member still shows to their own room, which the mesh shows them to anyway. A status we cannot read
 * counts as Invisible, so one still opening never shows an Invisible member online.
 */
export const appearsOnline = (p: SeenSpacePresence, currentRoomId: string | null): boolean =>
  p.leftAt === undefined && ((p.peer.status ?? 'invisible') !== 'invisible' || (currentRoomId !== null && p.roomId === currentRoomId));

/** Room occupancy without us: the other members whose presence names the room, Invisible ones included. */
export const othersInRoom = (spacePresence: readonly SeenSpacePresence[], selfUserId: string | undefined, roomId: string): number =>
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

export interface CantConnect {
  words: string;
  remedy: 'update' | 'reconnect' | null;
  /** The server refused us: no row or click can carry a join until the session is rejoined. */
  final: boolean;
}

/** Why the connection is refused or failing, or null while it works or is only opening. */
export function cantConnect(s: SignalingState): CantConnect | null {
  if (s.status !== 'kicked' && s.status !== 'error') return null;
  return { words: s.error ?? '', remedy: s.updateRequired ? 'update' : s.status === 'error' ? 'reconnect' : null, final: s.status === 'kicked' };
}

export const readCantConnect = (): CantConnect | null => cantConnect(readPresence());

/** Both null, or flat objects holding the same values under the same keys. */
export function sameFields<T extends object>(a: T | null, b: T | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}
