import type { ClientMessage, Room } from './protocol';
import { ownerHead, type MovedMark } from './identity';
import { ledgerAbove, type SpaceLedger } from './ledger';
import { DEFAULT_ROOMS, type SpaceInfo, type SpaceOwnerField, type SpaceRoom } from './settings';

/** The record's rooms as the wire carries them; null while one has no box, since a list without it would delete it. */
export function wireRooms(rooms: readonly SpaceRoom[]): Room[] | null {
  if (rooms.some((r) => !r.box)) return null;
  return rooms.map(({ label: _label, icon: _icon, sealed: _sealed, box, ...room }) => ({ ...room, box: box! }));
}

/** The Space fields a join carries; a server holding no record of the Space seeds itself from them. */
export type SpaceJoinFields = Pick<Extract<ClientMessage, { type: 'join' }>, 'rooms' | 'ownerId' | 'ownerChain' | 'bannerBox' | 'uiAccentBox' | 'movedFrom'>;

export function spaceJoinFieldsOf(space: SpaceInfo | undefined, movedFrom: MovedMark[]): SpaceJoinFields {
  const { bannerDataUrl: bannerBox, uiAccentColor: uiAccentBox } = space?.boxes ?? {};
  return {
    rooms: wireRooms(space?.rooms ?? []) ?? [],
    ownerId: space?.ownerId ?? null,
    ...(space?.ownerChain ? { ownerChain: space.ownerChain } : {}),
    ...(bannerBox ? { bannerBox } : {}),
    ...(uiAccentBox ? { uiAccentBox } : {}),
    ...(movedFrom.length ? { movedFrom } : {}),
  };
}

/** What a host's in-app server adopts for a Space before anyone connects: the join fields, the owner's `seed-moderation` and the record's ledger. */
export type SpaceSeed = { id: string } & Omit<SpaceJoinFields, 'movedFrom'> & Omit<Extract<ClientMessage, { type: 'seed-moderation' }>, 'type'> & { ledger?: SpaceLedger };

/** Moved marks are not seeded: a moved Space's old id is not served by the in-app server. */
export function spaceSeedOf(space: SpaceInfo): SpaceSeed {
  const { movedFrom: _movedFrom, ...fields } = spaceJoinFieldsOf(space, []);
  return {
    id: space.id,
    ...fields,
    fallbackUrls: space.fallbackSignalingUrls ?? [],
    ...(space.boxes?.name ? { spaceNameBox: space.boxes.name } : {}),
    ...(space.boxes?.note ? { noteBox: space.boxes.note } : {}),
    ...(space.ledger ? { ledger: space.ledger } : {}),
  };
}

/** What the server holds of a Space: `undefined` on a box field means it holds no record of it, `null` a cleared one. */
export type SpaceSnapshot = Omit<SpaceSeed, 'spaceNameBox' | 'bannerBox' | 'uiAccentBox' | 'noteBox'> & {
  spaceNameBox?: string | null;
  bannerBox?: string | null;
  uiAccentBox?: string | null;
  noteBox?: string | null;
};

/** What a room shows while its box has not opened: its place in the list. */
export const unopenedRoom = (index: number): Pick<SpaceRoom, 'label' | 'icon'> => ({ label: `Room ${index + 1}`, icon: DEFAULT_ROOMS[0]!.icon });

/**
 * A box for an owner field from the server, onto the record: one we already hold changes nothing, a new
 * one is held and marked for opening while the field keeps showing what it did, and null clears it.
 */
export function receiveOwnerBox(space: SpaceInfo, field: SpaceOwnerField, box: string | null): Partial<SpaceInfo> {
  const held = space.boxes?.[field];
  if (box === held) return {};
  // Our own value, not sealed yet: a server holding no copy of it answers null, which must not clear it.
  if (box === null && held === undefined && space[field] != null) return {};
  const others = (space.sealed ?? []).filter((f) => f !== field);
  const sealed = box === null ? others : [...others, field];
  return { boxes: { ...space.boxes, [field]: box }, sealed: sealed.length ? sealed : undefined, ...(box === null ? { [field]: null } : {}) };
}

/** Each owner field's box from the server onto the record, in turn. */
export function receiveOwnerBoxes(space: SpaceInfo, boxes: [SpaceOwnerField, string | null][]): Partial<SpaceInfo> {
  let next = space;
  const patch: Partial<SpaceInfo> = {};
  for (const [field, box] of boxes) {
    const step = receiveOwnerBox(next, field, box);
    next = { ...next, ...step };
    Object.assign(patch, step);
  }
  return patch;
}

/**
 * The server's room list onto ours. A room keeps what it opened to while its box is the one we hold;
 * a new box is marked for opening and shows our label meanwhile, or its place in the list.
 */
export function mergeRooms(held: readonly SpaceRoom[], wire: readonly Room[]): SpaceRoom[] {
  return wire.map((room, i) => {
    const mine = held.find((r) => r.id === room.id);
    if (mine && mine.box === room.box) {
      // The held object itself when nothing changed: the record compares by JSON, so a rebuilt room in another key order would save again.
      const same = mine.createdBy === room.createdBy && mine.userLimit === room.userLimit && String(mine.featuresOff) === String(room.featuresOff);
      return same ? mine : { ...room, label: mine.label, icon: mine.icon, ...(mine.sealed ? { sealed: true as const } : {}) };
    }
    const shown = mine ?? unopenedRoom(i);
    return { ...room, label: shown.label, icon: shown.icon, sealed: true as const };
  });
}

/** The record's fields a snapshot of its Space moves; only a primary takes the unsigned ones, being the one that took the owner's edits. */
export function seedOntoRecord(space: SpaceInfo, snap: SpaceSnapshot, primary: boolean): Partial<SpaceInfo> | null {
  const patch: Partial<SpaceInfo> = {};
  if (snap.ownerId && (!space.ownerId || ownerHead(snap.ownerId, snap.ownerChain).gen > ownerHead(space.ownerId, space.ownerChain).gen)) {
    patch.ownerId = snap.ownerId;
    patch.ownerChain = snap.ownerChain;
  }
  if (snap.ledger && ledgerAbove(snap.ledger, space.ledger)) patch.ledger = snap.ledger;
  // A backup refused unsigned edits, so its copy of rooms, name and banner is no newer than the record.
  if (primary) {
    if (JSON.stringify(snap.fallbackUrls) !== JSON.stringify(space.fallbackSignalingUrls ?? [])) patch.fallbackSignalingUrls = [...snap.fallbackUrls];
    if (snap.rooms.length) patch.rooms = mergeRooms(space.rooms, snap.rooms);
    const boxes: [SpaceOwnerField, string | null | undefined][] = [
      ['name', snap.spaceNameBox],
      ['bannerDataUrl', snap.bannerBox],
      ['uiAccentColor', snap.uiAccentBox],
      ['note', snap.noteBox],
    ];
    Object.assign(patch, receiveOwnerBoxes(space, boxes.filter((e): e is [SpaceOwnerField, string | null] => e[1] !== undefined)));
  }
  const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(space[key as keyof SpaceInfo]));
  return changed ? patch : null;
}
