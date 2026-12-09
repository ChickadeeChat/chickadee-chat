import { OWNER_FIELDS, SPACE_OWNER_FIELDS, isIdentityKey, type OwnerFieldKey, type OwnerLink, type SpaceSeed } from '@chickadee/shared';
import { chainReaches } from './identity';
import { logTag } from './logTag';
import {
  OWNER_FIELD_STORES,
  broadcastSpace,
  ownerChainOf,
  recordOwner,
  recordedOwner,
  seedRoomList,
  spaceFallbacks,
  spaceOwnerChains,
  spaces,
  writeFallbacks,
  type Connection,
} from './state';

export type SpaceSeedParts = Partial<Pick<SpaceSeed, 'ownerId' | 'ownerChain' | 'rooms' | 'fallbackUrls' | OwnerFieldKey>>;

/**
 * Applies each part by its own rule; an omitted part does nothing. The owner is seeded when the Space has none and
 * moved along newer verified hand-overs when it has one. Every other part is adopted only where the server holds no
 * record, which after a restart is exactly what a seed restores, so a duplicate or late seed changes nothing.
 * Only the backup list (when non-empty), the owner-seeded fields (name, note) and an advanced owner are broadcast.
 */
export function adoptSpaceSeed(spaceId: string, parts: SpaceSeedParts, except?: Connection): void {
  adoptOwner(spaceId, parts.ownerId, parts.ownerChain ?? [], except);

  const adopted: string[] = [];
  const heldFallbacks = spaceFallbacks.get(spaceId);
  // An empty list fills too: an owner who added backups after an earlier seed of [] still gets them taken.
  if (parts.fallbackUrls && (!heldFallbacks || (heldFallbacks.length === 0 && parts.fallbackUrls.length > 0))) {
    writeFallbacks(spaceId, parts.fallbackUrls);
    if (parts.fallbackUrls.length > 0) broadcastSpace(spaceId, { type: 'space-fallbacks-state', spaceId, urls: parts.fallbackUrls });
    adopted.push('fallbacks');
  }
  // An 'owner-seed' row comes only from the owner: a member's copy may be one the owner never wrote or predate a rename.
  // A 'join' row is adopted from any joiner, silently: banner eviction relies on the next joiner re-seeding it.
  for (const field of OWNER_FIELDS) {
    const row = SPACE_OWNER_FIELDS[field];
    const { map, write } = OWNER_FIELD_STORES[field];
    const box = parts[row.key];
    if (map.has(spaceId) || !box) continue;
    write(spaceId, box);
    if (row.restore !== 'owner-seed') continue;
    const state = row.state(spaceId, box, recordedOwner(spaceId)?.ownerId ?? '');
    if (state) broadcastSpace(spaceId, state);
    adopted.push(field);
  }
  if (adopted.length > 0) {
    console.log(`[seed-moderation] space ${logTag(spaceId)} restored ${adopted.join(', ')} from owner's persisted copy`);
  }

  // The list carries saved settings, so a stale copy wins only right after a restart.
  if (!spaces.has(spaceId) && parts.rooms && parts.rooms.length > 0) seedRoomList(spaceId, parts.rooms);
}

/**
 * Seeds an unowned Space with a member's saved owner and the hand-overs that led to them (each link after the first
 * signed by the one before), or moves an owned one along the hand-overs it carries from the recorded owner on, telling
 * everyone else in the Space. So a member offline across a hand-over and a restart who joins first seeds the owner before
 * it, and the next member holding the newer chain moves it on, while a chain can never lead away from the recorded owner.
 */
function adoptOwner(spaceId: string, ownerId: string | null | undefined, chain: readonly OwnerLink[], except?: Connection): void {
  const head = recordedOwner(spaceId);
  if (!head) {
    // Only an identity key can ever prove a join, so a saved owner from before identity keys seeds nobody.
    if (!isIdentityKey(ownerId)) return;
    if (chain.length > 0 && !(chain.at(-1)!.ownerId === ownerId && chainReaches(spaceId, chain[0]!, chain, ownerId))) return;
    recordOwner(spaceId, ownerId, chain);
    return;
  }
  const last = chain.at(-1);
  if (!last || last.gen <= head.gen || !chainReaches(spaceId, head, chain, last.ownerId)) return;
  recordOwner(spaceId, last.ownerId, [...(spaceOwnerChains.get(spaceId) ?? []), ...chain.filter((link) => link.gen > head.gen)]);
  broadcastSpace(spaceId, { type: 'owner-state', spaceId, ownerId: last.ownerId, ...ownerChainOf(spaceId) }, except);
}
