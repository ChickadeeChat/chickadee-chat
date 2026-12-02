import { isIdentityKey, type OwnerLink, type Room } from '@chickadee/shared';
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
  spaceOwnerChains,
  spaceUiAccents,
  spaces,
  writeFallbacks,
  writeSpaceName,
  type Connection,
} from './state';

export interface SpaceSeedParts {
  ownerId?: string | null;
  ownerChain?: readonly OwnerLink[];
  rooms?: Room[];
  bannerBox?: string | null;
  uiAccentBox?: string | null;
  /** Who a seeded banner is recorded as set by. */
  setBy?: string;
  fallbackUrls?: string[];
  spaceNameBox?: string;
}

/**
 * Adopts each part only where the server holds no record, by that part's rule; a caller passes only the parts it may
 * seed, and an omitted part does nothing. Owners, bans and switches are sticky and only vanish together on a full
 * server restart, so "no record" precisely identifies the restart case, and duplicate or late seeds are harmless
 * no-ops. Only a part off its default is broadcast, since members already assume the default.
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
