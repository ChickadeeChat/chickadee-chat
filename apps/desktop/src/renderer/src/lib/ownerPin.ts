import { isFreshJoinWelcome, isIdentityKey, ownerHead, ownerSteps, type OwnerLink, type OwnerStep, type ServerMessage, type SpaceInfo } from '@chickadee/shared';
import { signedBy } from './identity';

type PinnedRecord = Pick<SpaceInfo, 'ownerId' | 'ownerChain'>;

/**
 * A Space record pins its owner: a server's owner is followed only along signed hand-overs from the one the record
 * holds, because a server with no record of the Space (a backup, or any server after a restart) is anyone's to claim.
 * A followed owner comes with the signatures still to check and what the record then holds, which nothing else decides.
 */
export type PinVerdict = { kind: 'follow'; steps: OwnerStep[]; patch: PinnedRecord } | { kind: 'mismatch' };

export function pinVerdict(spaceId: string, record: PinnedRecord | undefined, ownerId: string | null, chain: readonly OwnerLink[]): PinVerdict {
  // A server naming no owner changes nothing: the record keeps its own.
  if (!ownerId) return { kind: 'follow', steps: [], patch: {} };
  // Every write names the chain, so a new owner never keeps the last one's, and a chain only when it leads to the owner, which every reader assumes.
  const patch = { ownerId, ownerChain: chain.at(-1)?.ownerId === ownerId ? [...chain] : undefined };
  // The record holds no identity-key owner yet (none, or one from before identity keys): the first one named stands.
  if (!isIdentityKey(record?.ownerId)) return { kind: 'follow', steps: [], patch };
  const steps = ownerSteps(spaceId, ownerHead(record.ownerId, record.ownerChain), chain, ownerId);
  if (!steps) return { kind: 'mismatch' };
  // Nothing past the record's generation: it keeps its own hand-overs.
  return { kind: 'follow', steps, patch: steps.length > 0 ? patch : {} };
}

/** The verdict on a message that names the active Space's owner, or null for any other message; `readRecord` only for the first. */
export function ownerVerdictOf(spaceId: string, msg: ServerMessage, readRecord: (spaceId: string) => PinnedRecord | undefined): PinVerdict | null {
  const named = (msg.type === 'owner-state' && msg.spaceId === spaceId) || (msg.type === 'welcome' && isFreshJoinWelcome(msg)) ? msg : null;
  return named ? pinVerdict(spaceId, readRecord(spaceId), named.ownerId ?? null, named.ownerChain ?? []) : null;
}

export async function stepsHold(steps: readonly OwnerStep[]): Promise<boolean> {
  return (await Promise.all(steps.map((step) => signedBy(step.signer, step.message, step.sig)))).every(Boolean);
}
