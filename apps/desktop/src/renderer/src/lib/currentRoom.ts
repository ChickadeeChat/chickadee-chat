import { evaluateRoomEntry, roomCapacity, type Room, type RoomEntryDecision } from '@chickadee/shared';
import { readPresence } from './presence';
import { readSetting, store } from './settings';
import { readSpace } from './spaceRecord';

/** Why a room was not entered. */
export type RoomRefusal = Exclude<RoomEntryDecision, 'ok'>;

/**
 * The Room this client is in, as far as it knows: set by a join it asked for,
 * cleared by a leave, a room kick or a session that ended. The one copy: every
 * join reads it as its socket opens, and the wire, local media and the view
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

function write(next: string | null): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

function activeSpace() {
  const space = readSpace(readSetting('activeSpaceId'));
  const userId = store.getUserId();
  return { rooms: space?.rooms ?? [], userId, isOwner: !!userId && space?.ownerId === userId };
}

/**
 * Enters `id` unless its lock or its cap refuses it. The server refuses too, but
 * only after leaving the current room, so this is what keeps you where you were;
 * who a lock remembers is the server's alone, so a lock refuses them here.
 */
export function joinRoom(id: string): RoomRefusal | undefined {
  const { rooms, userId, isOwner } = activeSpace();
  const { lockedRooms, spacePresence } = readPresence();
  const entry = evaluateRoomEntry({
    locked: lockedRooms.includes(id),
    knownToLock: false,
    isOwner,
    memberCount: spacePresence.filter((p) => p.peer.userId !== userId && p.roomId === id).length,
    cap: roomCapacity(rooms.find((r) => r.id === id)),
  });
  if (entry !== 'ok') return entry;
  joinedAt = Date.now();
  write(id);
  return undefined;
}

export function leaveRoom(): void {
  write(null);
}

/** A member manages one room at most, which the server holds them to; the owner any number. */
export function atRoomQuota(): boolean {
  const { rooms, userId, isOwner } = activeSpace();
  return !isOwner && rooms.some((r) => r.createdBy === userId);
}

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
}

export type RoomCreateRefusal = 'quota' | 'taken';

/** Adds a room from `draft` and enters it. Its id is its slug, so a name slugging to a room's id is taken. */
export function createRoom(
  draft: Pick<Room, 'label' | 'icon' | 'userLimit' | 'featuresOff'>,
  editRooms: (change: (rooms: Room[]) => Room[]) => void,
): RoomCreateRefusal | undefined {
  if (atRoomQuota()) return 'quota';
  const { rooms, userId } = activeSpace();
  const { label, icon, userLimit, featuresOff } = draft;
  const id = slugify(label);
  if (rooms.some((r) => r.id === id)) return 'taken';
  editRooms((current) => [
    ...current,
    {
      id,
      label,
      icon,
      ...(userLimit !== undefined ? { userLimit } : {}),
      ...(featuresOff ? { featuresOff } : {}),
      ...(userId ? { createdBy: userId } : {}),
    },
  ]);
  joinRoom(id);
  return undefined;
}

export type RoomClick = 'join' | 'leave' | 'ignore';

/** What a click on a room row means: your own room toggles you out, except in the dock, where it is easy to misclick. */
export function decideRoomClick(p: {
  id: string;
  current: string | null;
  compact: boolean;
  sinceJoinMs: number;
  hasSpace: boolean;
}): RoomClick {
  if (!p.hasSpace) return 'ignore';
  if (p.id !== p.current) return 'join';
  if (p.compact || p.sinceJoinMs < DOUBLE_CLICK_MS) return 'ignore';
  return 'leave';
}

export function clickRoom(id: string): RoomRefusal | undefined {
  const click = decideRoomClick({
    id,
    current,
    compact: readSetting('compactMode'),
    sinceJoinMs: Date.now() - joinedAt,
    hasSpace: readSetting('activeSpaceId') !== null,
  });
  if (click === 'leave') leaveRoom();
  return click === 'join' ? joinRoom(id) : undefined;
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetCurrentRoom(): void {
  joinedAt = 0;
  write(null);
}
