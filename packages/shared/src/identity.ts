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
