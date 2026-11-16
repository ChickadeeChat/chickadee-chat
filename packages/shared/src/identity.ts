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
}

/** A mark in shape (its signature still unchecked), or null. */
export function sanitizeMovedMark(value: unknown): MovedMark | null {
  if (!value || typeof value !== 'object') return null;
  const { spaceId, ownerId, sig } = value as Record<string, unknown>;
  const id = sanitizeSpaceOrRoomId(spaceId);
  const proof = sanitizeIdentityProof(sig);
  return id && isIdentityKey(ownerId) && proof ? { spaceId: id, ownerId, sig: proof } : null;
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
