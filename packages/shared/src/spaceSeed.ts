import type { ClientMessage, Room } from './protocol';
import type { MovedMark } from './identity';
import type { SpaceLedger } from './ledger';
import type { SpaceInfo, SpaceRoom } from './settings';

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
    ...(space.ledger ? { ledger: space.ledger } : {}),
  };
}
