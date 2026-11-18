import { DoorClosed, DoorOpen, KeyRound, WifiOff, type LucideIcon } from 'lucide-react';
import { canManageRoom, canModerate, MAX_ROOMS, wireRooms, withRoomFeature, type RoomFeature, type SpaceRoom } from '@chickadee/shared';
import { joinRoom, leaveRoom, readCurrentRoom } from './currentRoom';
import { emit } from './outbox';
import { onBackupHost, othersInRoom, readPresence } from './presence';
import { sealSpaceRecord } from './spaceCipher';
import { activeSpaceKey } from './spaceKey';
import { moveById, randomId } from './spaceOps';
import { patchSpace, readActiveSpace, readSpace } from './spaceRecord';
import { isSpaceLive } from './spaces';
import { showToast } from './toasts';

export type RoomDraft = Pick<SpaceRoom, 'label' | 'icon' | 'userLimit' | 'featuresOff'>;
export type RoomPatch = Partial<Pick<SpaceRoom, 'label' | 'icon' | 'userLimit'>>;

export const ROOM_QUOTA_NOTICE = 'You already manage a room. Delete it to create another.';
export const ROOM_CAP_NOTICE = `This Space is full at ${MAX_ROOMS} rooms. Delete one to create another.`;
export const ROOM_OFFLINE_NOTICE = 'Not connected to this Space';
export const ROOM_KEY_NOTICE = 'Rooms here need the full invite code';
export const ROOM_BACKUP_NOTICE = 'Rooms change on the main host';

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
  room: SpaceRoom | undefined;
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
    othersInRoom: othersInRoom(spacePresence, userId, roomId),
    locked: lockedRooms.includes(roomId),
  });
}

export function mayReorderRooms(): boolean {
  return readActiveSpace().isOwner && connected();
}

/**
 * Saves a change to the active Space's room list, and sends it while connected, once every room is
 * sealed. Offline, or without the key to seal it, it is only saved, and the server's list wins on the
 * next join; it is never held for later, since a whole list pushed then would undo other members' edits.
 * Resolves whether it was sent.
 */
/** True, with a toast, on a backup host, which takes no room-list write. */
function refusedOnBackup(): boolean {
  if (!onBackupHost(readPresence())) return false;
  showToast(ROOM_BACKUP_NOTICE, { ms: 4000, icon: DoorClosed });
  return true;
}

async function writeRooms(change: (rooms: SpaceRoom[]) => SpaceRoom[]): Promise<boolean> {
  if (refusedOnBackup()) return false;
  const { space } = readActiveSpace();
  if (!space || !patchSpace(space.id, { rooms: change(space.rooms) }) || !connected()) return false;
  await sealSpaceRecord(space.id);
  const record = readSpace(space.id);
  const rooms = wireRooms(record?.rooms ?? []);
  if (!rooms || !isSpaceLive(space.id)) return false;
  // Sent as built on the revision last heard; ours is the next one, so a second quick edit is built on this one.
  const rev = record?.roomsRev ?? 0;
  patchSpace(space.id, { roomsRev: rev + 1 });
  emit({ type: 'update-rooms', spaceId: space.id, rooms, rev });
  return true;
}

/** A member manages one room at most, which the server holds them to; the owner any number. */
export function atRoomQuota(): boolean {
  const { rooms, userId, isOwner } = readActiveSpace();
  return !isOwner && rooms.some((r) => r.createdBy === userId);
}

/**
 * False, with a toast, unless a new room would reach the server now (live, with the key every room is sealed
 * under) and the quota and the server's room cap allow it: said before the dialog opens rather than on a submit that goes nowhere.
 */
export function mayCreateRoom(): boolean {
  const { space } = readActiveSpace();
  const refusal: [string, LucideIcon] | null =
    !space || !isSpaceLive(space.id)
      ? [ROOM_OFFLINE_NOTICE, WifiOff]
      : onBackupHost(readPresence())
        ? [ROOM_BACKUP_NOTICE, DoorClosed]
        : !activeSpaceKey()
          ? [ROOM_KEY_NOTICE, KeyRound]
          : atRoomQuota()
            ? [ROOM_QUOTA_NOTICE, DoorOpen]
            : space.rooms.length >= MAX_ROOMS
              ? [ROOM_CAP_NOTICE, DoorClosed]
              : null;
  if (refusal) showToast(refusal[0], { ms: 4000, icon: refusal[1] });
  return !refusal;
}

/** Adds a room from `draft` and enters it once the server has it, since it refuses a room its list lacks. False where `mayCreateRoom` refuses. */
export function createRoom(draft: RoomDraft): boolean {
  if (!mayCreateRoom()) return false;
  const { userId } = readActiveSpace();
  const { label, icon, userLimit, featuresOff } = draft;
  const id = randomId(10);
  void writeRooms((current) => [
    ...current,
    {
      id,
      label,
      icon,
      ...(userLimit !== undefined ? { userLimit } : {}),
      ...(featuresOff ? { featuresOff } : {}),
      ...(userId ? { createdBy: userId } : {}),
    },
  ]).then((sent) => {
    if (sent) joinRoom(id);
  });
  return true;
}

// Edits never move anyone: the room `id` is the signaling room, and it stays put.
function patchRoom(id: string, patch: Partial<SpaceRoom>): void {
  void writeRooms((current) =>
    current.map((r) => {
      if (r.id !== id) return r;
      if (patch.label === undefined && patch.icon === undefined) return { ...r, ...patch };
      // Sealed again from the new label and icon.
      const { box: _box, sealed: _sealed, ...plain } = r;
      return { ...plain, ...patch };
    }),
  );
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
  void writeRooms((current) => moveById(current, id, beforeId));
}

export function deleteRoom(id: string): void {
  // Before the leave: a delete the backup refuses must not take us out of the room either.
  if (!readRoomAuthority(id).canManage || refusedOnBackup()) return;
  void writeRooms((current) => current.filter((r) => r.id !== id));
  if (id === readCurrentRoom()) leaveRoom();
}

export function lockRoom(id: string, locked: boolean): void {
  if (readRoomAuthority(id).canLock) emit({ type: 'set-room-lock', room: id, locked });
}
