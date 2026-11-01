import { evaluateRoomEntry, type RoomEntryDecision } from '@chickadee/shared';
import { fnv1aHash } from './hash';
import { othersInRoom, readCantConnect, readPresence } from './presence';
import { readSetting } from './settings';
import { lacksSpaceKey } from './spaceKey';
import { readActiveSpace } from './spaceRecord';

/** Why a room was not entered. */
export type RoomRefusal = Exclude<RoomEntryDecision, 'ok'>;

/**
 * The Room this client is in, as far as it knows: set by a join it asked for,
 * cleared by a leave, a room kick or a session that ended. The one copy: every
 * join reads it as its socket opens, and the wire, local capture and the view
 * follow it rather than being told.
 */
let current: string | null = null;
let joinedAt = 0;
const listeners = new Set<() => void>();

/** A second click on the room just joined is the rest of a double-click, not a leave. */
const DOUBLE_CLICK_MS = 600;

export function readCurrentRoom(): string | null {
  return current;
}

export function subscribeCurrentRoom(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A room's id is its name's slug, so the log gets a hash: two peers' reports of one call still share it. */
function callMarker(room: string | null): string {
  return fnv1aHash(`${readSetting('activeSpaceId')}:${room}`);
}

function write(next: string | null): void {
  if (next === current) return;
  console.info(next ? `[room] joined ${callMarker(next)}` : `[room] left ${callMarker(current)}`);
  current = next;
  for (const listener of listeners) listener();
}

/**
 * Enters `id` unless its lock or its cap refuses it. The server refuses too, but
 * only after leaving the current room, so this is what keeps you where you were;
 * who a lock remembers is the server's alone, so a lock refuses them here.
 */
export function joinRoom(id: string): RoomRefusal | undefined {
  const { rooms, userId, isOwner } = readActiveSpace();
  const { lockedRooms, spacePresence } = readPresence();
  const entry = evaluateRoomEntry({
    locked: lockedRooms.includes(id),
    knownToLock: false,
    isOwner,
    memberCount: othersInRoom(spacePresence, userId, id),
    room: rooms.find((r) => r.id === id),
  });
  if (entry !== 'ok') return entry;
  joinedAt = Date.now();
  write(id);
  return undefined;
}

export function leaveRoom(): void {
  write(null);
}

export type RoomClick = 'join' | 'leave' | 'ignore';

/** What a click on a room row means: your own room toggles you out, in every mode. */
export function decideRoomClick(p: {
  id: string;
  current: string | null;
  sinceJoinMs: number;
  hasSpace: boolean;
  /** Refused or retrying slowly, so nothing could carry the join: each failed retry leaves the room. */
  refused: boolean;
  /** Keyed members are here and we hold no Space key, so a room of them would never link to us. */
  needsKey: boolean;
}): RoomClick {
  if (!p.hasSpace || p.refused) return 'ignore';
  if (p.id !== p.current) return p.needsKey ? 'ignore' : 'join';
  if (p.sinceJoinMs < DOUBLE_CLICK_MS) return 'ignore';
  return 'leave';
}

export function clickRoom(id: string): RoomRefusal | undefined {
  const click = decideRoomClick({
    id,
    current,
    sinceJoinMs: Date.now() - joinedAt,
    hasSpace: readSetting('activeSpaceId') !== null,
    refused: !!readCantConnect(),
    needsKey: lacksSpaceKey(),
  });
  if (click === 'leave') leaveRoom();
  return click === 'join' ? joinRoom(id) : undefined;
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetCurrentRoom(): void {
  joinedAt = 0;
  write(null);
}
