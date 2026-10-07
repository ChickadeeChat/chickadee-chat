import { canManageRoom, canModerate, withRoomFeature, type ClientMessage, type Room, type RoomFeature } from '@chickadee/shared';
import { joinRoom, leaveRoom, readCurrentRoom } from './currentRoom';
import { readPresence } from './presence';
import { moveRoom } from './spaceOps';
import { patchSpace, readActiveSpace } from './spaceRecord';
import { showToast } from './toasts';

export type RoomDraft = Pick<Room, 'label' | 'icon' | 'userLimit' | 'featuresOff'>;
export type RoomPatch = Partial<Pick<Room, 'label' | 'icon' | 'userLimit'>>;
export type RoomCreateRefusal = 'quota' | 'taken';
/** What the wire must carry for a room operation; emitted only while connected. */
export type RoomSend = Extract<ClientMessage, { type: 'update-rooms' | 'set-room-lock' }>;

export const ROOM_QUOTA_NOTICE = 'You already manage a room. Delete it to create another.';

const sendListeners = new Set<(message: RoomSend) => void>();

export function subscribeRoomSends(listener: (message: RoomSend) => void): () => void {
  sendListeners.add(listener);
  return () => {
    sendListeners.delete(listener);
  };
}

function emit(message: RoomSend): void {
  for (const listener of sendListeners) listener(message);
}

const connected = (): boolean => readPresence().status === 'connected';

export interface RoomAuthority {
  canManage: boolean;
  canModerate: boolean;
  canLock: boolean;
  locked: boolean;
  /** People inside right now, self included. */
  occupancy: number;
}

export interface RoomAuthorityContext {
  room: Room | undefined;
  userId: string;
  isOwner: boolean;
  isModerator: boolean;
  connected: boolean;
  currentRoomId: string | null;
  /** Everyone else in the room; an offline member's entry carries roomId null. */
  othersInRoom: number;
  locked: boolean;
}

export function roomAuthority(roomId: string, ctx: RoomAuthorityContext): RoomAuthority {
  const here = roomId === ctx.currentRoomId;
  const occupancy = ctx.othersInRoom + (here ? 1 : 0);
  const moderate = canModerate('lock-room', {
    isOwner: ctx.isOwner,
    isModerator: ctx.isModerator,
    inActorRoom: here,
    targetIsOwner: false,
    targetIsSelf: false,
  });
  return {
    canManage: !!ctx.room && canManageRoom(ctx.room, { isOwner: ctx.isOwner, userId: ctx.userId }),
    canModerate: moderate,
    // The server no-ops an empty room's lock, since nothing would ever clear it.
    canLock: ctx.connected && moderate && occupancy > 0,
    locked: ctx.locked,
    occupancy,
  };
}

export function readRoomAuthority(roomId: string): RoomAuthority {
  const { rooms, userId, isOwner } = readActiveSpace();
  const { status, spacePresence, lockedRooms, selfId, moderatorId } = readPresence();
  return roomAuthority(roomId, {
    room: rooms.find((r) => r.id === roomId),
    userId,
    isOwner,
    isModerator: selfId != null && moderatorId === selfId,
    connected: status === 'connected',
    currentRoomId: readCurrentRoom(),
    othersInRoom: spacePresence.filter((p) => p.peer.userId !== userId && p.roomId === roomId).length,
    locked: lockedRooms.includes(roomId),
  });
}

export function mayReorderRooms(): boolean {
  return readActiveSpace().isOwner && connected();
}

/**
 * Saves a change to the active Space's room list, and sends it while connected.
 * Offline it is only saved, and the server's list wins on the next join; it is
 * never held for later, since a whole list pushed then would undo other members' edits.
 */
function writeRooms(change: (rooms: Room[]) => Room[]): void {
  const { space } = readActiveSpace();
  if (!space) return;
  const next = change(space.rooms);
  if (patchSpace(space.id, { rooms: next }) && connected()) {
    emit({ type: 'update-rooms', spaceId: space.id, rooms: next });
  }
}

/** A member manages one room at most, which the server holds them to; the owner any number. */
export function atRoomQuota(): boolean {
  const { rooms, userId, isOwner } = readActiveSpace();
  return !isOwner && rooms.some((r) => r.createdBy === userId);
}

/** False at the quota, said before the dialog opens rather than on a submit the server would bounce. */
export function mayCreateRoom(): boolean {
  if (!atRoomQuota()) return true;
  showToast(ROOM_QUOTA_NOTICE, { ms: 4000 });
  return false;
}

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
}

/** Adds a room from `draft` and enters it. Its id is its slug, so a name slugging to a room's id is taken. */
export function createRoom(draft: RoomDraft): RoomCreateRefusal | undefined {
  if (atRoomQuota()) {
    showToast(ROOM_QUOTA_NOTICE, { ms: 4000 });
    return 'quota';
  }
  const { rooms, userId } = readActiveSpace();
  const { label, icon, userLimit, featuresOff } = draft;
  const id = slugify(label);
  if (rooms.some((r) => r.id === id)) return 'taken';
  writeRooms((current) => [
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

// Edits never move anyone: the room `id` is the signaling room, and it stays put.
function patchRoom(id: string, patch: Partial<Room>): void {
  writeRooms((current) => current.map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

export function editRoom(id: string, patch: RoomPatch): void {
  if (!readRoomAuthority(id).canManage) return;
  patchRoom(id, patch);
}

export function setRoomFeature(id: string, feature: RoomFeature, enabled: boolean): void {
  if (!readRoomAuthority(id).canManage) return;
  const room = readActiveSpace().rooms.find((r) => r.id === id);
  patchRoom(id, { featuresOff: withRoomFeature(room?.featuresOff, feature, enabled) });
}

export function reorderRoom(id: string, beforeId: string | null): void {
  if (!mayReorderRooms()) return;
  writeRooms((current) => moveRoom(current, id, beforeId));
}

export function deleteRoom(id: string): void {
  if (!readRoomAuthority(id).canManage) return;
  writeRooms((current) => current.filter((r) => r.id !== id));
  if (id === readCurrentRoom()) leaveRoom();
}

export function lockRoom(id: string, locked: boolean): void {
  if (readRoomAuthority(id).canLock) emit({ type: 'set-room-lock', room: id, locked });
}
