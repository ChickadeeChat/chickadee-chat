import { isIdentityKey, type OwnerLink, type SpaceSeed } from '@chickadee/shared';
import { chainReaches } from './identity';
import { logTag } from './logTag';
import {
  broadcastSpace,
  ownerChainOf,
  recordOwner,
  recordedOwner,
  rememberBanner,
  rememberUiAccent,
  seedRoomList,
  spaceBanners,
  spaceFallbacks,
  spaceNames,
  spaceNotes,
  spaceOwnerChains,
  spaceUiAccents,
  spaces,
  writeFallbacks,
  writeSpaceName,
  writeSpaceNote,
  type Connection,
} from './state';

export type SpaceSeedParts = Partial<Pick<SpaceSeed, 'ownerId' | 'ownerChain' | 'rooms' | 'bannerBox' | 'uiAccentBox' | 'fallbackUrls' | 'spaceNameBox' | 'noteBox'>> & {
  /** Who a seeded banner is recorded as set by. */
  setBy?: string;
};

/**
 * Applies each part by its own rule; an omitted part does nothing. The owner is seeded when the Space has none and
 * moved along newer verified hand-overs when it has one. Every other part is adopted only where the server holds no
 * record, which after a restart is exactly what a seed restores, so a duplicate or late seed changes nothing.
 * Only the backup list (when non-empty), the name, the note and an advanced owner are broadcast.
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
  // Owner-only, unlike the banner's any-joiner reseed: the owner set the name,
  // so the owner's copy is the one that cannot be a joiner's placeholder.
  if (!spaceNames.has(spaceId) && parts.spaceNameBox) {
    writeSpaceName(spaceId, parts.spaceNameBox);
    broadcastSpace(spaceId, { type: 'space-renamed', spaceId, box: parts.spaceNameBox });
    adopted.push('name');
  }
  // Owner-only like the name: any member holds the Space key, so a member's copy could be one the owner never wrote.
  if (!spaceNotes.has(spaceId) && parts.noteBox) {
    writeSpaceNote(spaceId, parts.noteBox);
    broadcastSpace(spaceId, { type: 'space-note-state', spaceId, box: parts.noteBox, updatedBy: recordedOwner(spaceId)?.ownerId ?? '' });
    adopted.push('note');
  }
  if (adopted.length > 0) {
    console.log(`[seed-moderation] space ${logTag(spaceId)} restored ${adopted.join(', ')} from owner's persisted copy`);
  }

  // The list carries saved settings, so a stale copy wins only right after a restart.
  if (!spaces.has(spaceId) && parts.rooms && parts.rooms.length > 0) seedRoomList(spaceId, parts.rooms);

  // Adopt-if-absent, and only a non-null box.
  if (!spaceBanners.has(spaceId) && parts.bannerBox != null) rememberBanner(spaceId, { box: parts.bannerBox, setBy: parts.setBy ?? '' });
  if (!spaceUiAccents.has(spaceId) && parts.uiAccentBox != null) rememberUiAccent(spaceId, parts.uiAccentBox);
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
