import { MAX_MOVED_FROM, sanitizeSpaceOrRoomId } from './sanitize';

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;
const BASE64URL_86 = /^[A-Za-z0-9_-]{86}$/;

/** A userId is a raw Ed25519 public key in base64url, so anyone can check what it signed. */
export function isIdentityKey(value: unknown): value is string {
  return typeof value === 'string' && BASE64URL_43.test(value);
}

/** An Ed25519 signature in base64url; anything else is '' (a join with it is refused). */
export function sanitizeIdentityProof(value: unknown): string {
  return typeof value === 'string' && BASE64URL_86.test(value) ? value : '';
}

/** 32 random bytes in base64url. */
export function sanitizeChallengeNonce(value: unknown): string | null {
  return typeof value === 'string' && BASE64URL_43.test(value) ? value : null;
}

/**
 * What a join's `proof` signs. The host is the one the client dialed, as `URL.host` lowercases it, so a
 * server cannot hand its own challenge on to another host.
 */
export function joinProofMessage(nonce: string, host: string, spaceId: string): string {
  return JSON.stringify(['chickadee/join/v1', nonce, host, spaceId]);
}

/** What an owner signs to move a Space away: only the id it leaves, since a forwarding pointer would lead anyone holding the old code to the new one. */
export function moveStatement(spaceId: string): string {
  return JSON.stringify(['chickadee/space-moved/v1', spaceId]);
}

/** A Space its owner moved away from, with that owner's signature over `moveStatement`. */
export interface MovedMark {
  spaceId: string;
  ownerId: string;
  sig: string;
  /** The hand-overs that led to `ownerId`, so a server recording no owner still refuses a member who missed one and names the owner before it. */
  ownerChain?: OwnerLink[];
}

/** A mark in shape (its signatures still unchecked), or null; hand-overs that do not end at its owner are left off. */
export function sanitizeMovedMark(value: unknown): MovedMark | null {
  if (!value || typeof value !== 'object') return null;
  const { spaceId, ownerId, sig, ownerChain } = value as Record<string, unknown>;
  const id = sanitizeSpaceOrRoomId(spaceId);
  const proof = sanitizeIdentityProof(sig);
  if (!id || !isIdentityKey(ownerId) || !proof) return null;
  const chain = sanitizeOwnerChain(ownerChain);
  return { spaceId: id, ownerId, sig: proof, ...(chain.at(-1)?.ownerId === ownerId ? { ownerChain: chain } : {}) };
}

/** One mark per Space, the first kept, at most MAX_MOVED_FROM. */
export function sanitizeMovedMarks(value: unknown): MovedMark[] {
  const out: MovedMark[] = [];
  for (const entry of Array.isArray(value) ? value : []) {
    if (out.length >= MAX_MOVED_FROM) break;
    const mark = sanitizeMovedMark(entry);
    if (mark && !out.some((m) => m.spaceId === mark.spaceId)) out.push(mark);
  }
  return out;
}

/** What an owner signs to hand a Space on: the owner of the next generation. Numbered, so an old hand-over replayed cannot undo a later one. */
export function ownerStatement(spaceId: string, gen: number, ownerId: string): string {
  return JSON.stringify(['chickadee/space-owner/v1', spaceId, gen, ownerId]);
}

/** One hand-over: generation `gen`'s owner, with the signature of the owner of `gen - 1`. A Space's creator, or its claimant, is generation 0. */
export interface OwnerLink {
  gen: number;
  ownerId: string;
  sig: string;
}

/** Hand-overs a server and every member keep per Space: a member who missed more needs the code again. */
export const MAX_OWNER_CHAIN = 8;

/** The newest MAX_OWNER_CHAIN links, in shape and consecutive; [] when any of them is not, since a broken run proves nothing. */
export function sanitizeOwnerChain(value: unknown): OwnerLink[] {
  const out: OwnerLink[] = [];
  for (const entry of Array.isArray(value) ? value.slice(-MAX_OWNER_CHAIN) : []) {
    const { gen, ownerId, sig } = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const proof = sanitizeIdentityProof(sig);
    if (!Number.isSafeInteger(gen) || (gen as number) < 1 || !isIdentityKey(ownerId) || !proof) return [];
    if (out.length > 0 && gen !== out.at(-1)!.gen + 1) return [];
    out.push({ gen: gen as number, ownerId, sig: proof });
  }
  return out;
}

/** A Space's owner and its generation: the last link's, or generation 0 with no links. */
export function ownerHead(ownerId: string, chain: readonly OwnerLink[] | undefined): { ownerId: string; gen: number } {
  return { ownerId, gen: chain?.at(-1)?.gen ?? 0 };
}

/** One signature to check on the way along a chain. */
export interface OwnerStep {
  signer: string;
  message: string;
  sig: string;
}

/**
 * The signatures to check to get from `from` to `toOwnerId` along `chain`, each link after `from.gen` signed by the owner
 * before it: [] when the chain holds nothing past `from` and `toOwnerId` is `from`'s owner, null when the chain cannot get there (a gap, or it ends elsewhere).
 */
export function ownerSteps(spaceId: string, from: { ownerId: string; gen: number }, chain: readonly OwnerLink[], toOwnerId: string): OwnerStep[] | null {
  const next = chain.filter((link) => link.gen > from.gen);
  if (next.length === 0) return from.ownerId === toOwnerId ? [] : null;
  if (next[0]!.gen !== from.gen + 1 || next.at(-1)!.ownerId !== toOwnerId) return null;
  let signer = from.ownerId;
  return next.map((link) => {
    const step = { signer, message: ownerStatement(spaceId, link.gen, link.ownerId), sig: link.sig };
    signer = link.ownerId;
    return step;
  });
}
