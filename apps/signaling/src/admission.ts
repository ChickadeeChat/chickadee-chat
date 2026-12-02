import { isIdentityKey, ownerHead, type ClientMessage, type MovedMark, type ServerMessage } from '@chickadee/shared';
import { MAX_SPACE_MEMBERS } from './config';
import { chainReaches } from './identity';
import { countStat } from './stats';
import { hasStickyRoomFor, inLockGrace, movedMark, ownerChainOf, recordedOwner, rosterKnows, spaceBans, spaceConnections, spaceMoved, spaceOwners, switchOn } from './state';

type JoinDenied = Extract<ServerMessage, { type: 'join-denied' }>;
export type JoinRefusal = JoinDenied | 'at-capacity';

/**
 * The mark that moved a Space away from `from`: filed under that owner, or under one the mark's hand-overs lead to
 * from it, every link verified, since a member who missed a hand-over still names the owner before it.
 */
function markFor(spaceId: string, from: { ownerId: string; gen: number } | null): MovedMark | undefined {
  if (!from) return undefined;
  const filed = movedMark(spaceId, from.ownerId);
  if (filed) return filed;
  for (const mark of spaceMoved.values()) {
    if (mark.spaceId === spaceId && mark.ownerChain && chainReaches(spaceId, from, mark.ownerChain, mark.ownerId)) return mark;
  }
  return undefined;
}

/**
 * Every Space gate a proven join passes, in order, read from the server's state so a gate's inputs and the order are
 * tested together. Null admits the join; otherwise the refusal to send, or 'at-capacity' for a close. A denial that
 * removes the Space names its owner, which a client checks against its own record.
 */
export function admitJoin(join: Extract<ClientMessage, { type: 'join' }>): JoinRefusal | null {
  const { spaceId, userId } = join;
  const owner = spaceOwners.get(spaceId);
  const denied = (reason: JoinDenied['reason'], named: Omit<JoinDenied, 'type' | 'spaceId' | 'reason'> = {}): JoinDenied => ({ type: 'join-denied', spaceId, reason, ...named });

  // A mark counts under the owner the server records, else the one the join names,
  // since a restart leaves the old Space with no owner but its movers' marks.
  const mark = markFor(spaceId, recordedOwner(spaceId) ?? (isIdentityKey(join.ownerId) ? ownerHead(join.ownerId, join.ownerChain) : null));
  // A moved Space refuses everyone, the owner included, since nobody is left in it.
  if (mark) return denied('space-moved', { ownerId: mark.ownerId, ...(mark.ownerChain ? { ownerChain: mark.ownerChain } : ownerChainOf(spaceId)), sig: mark.sig });

  // Ban beats lock, so a banned user gets the honest reason even when the Space is also locked; a banned owner stays banned.
  if (spaceBans.get(spaceId)?.has(userId)) return denied('banned', owner ? { ownerId: owner, ...ownerChainOf(spaceId) } : {});

  // Lock Space blocks newcomers, not blips: the owner and anyone the presence roster knows (members and
  // <10-min-offline reconnects) get in, and anyone at all within the window of a re-seeded ledger restoring the lock.
  if (switchOn(spaceId, 'locked') && owner !== userId && !rosterKnows(spaceId, userId) && !inLockGrace(spaceId)) return denied('space-locked');

  // Counted by distinct userId, and an existing member is always readmitted, so a reconnect racing its own ghost can't be locked out of a full Space.
  const memberUserIds = new Set<string>();
  for (const c of spaceConnections.get(spaceId)?.values() ?? []) memberUserIds.add(c.peer.userId);
  if (!memberUserIds.has(userId) && memberUserIds.size >= MAX_SPACE_MEMBERS) {
    countStat('rejectSpaceFull');
    return denied('space-full');
  }

  // Refused like a server at capacity: a full sticky table must not evict a Space still in use.
  if (!hasStickyRoomFor(spaceId)) {
    countStat('rejectCapacity');
    return 'at-capacity';
  }
  return null;
}
