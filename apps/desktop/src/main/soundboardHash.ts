import { webcrypto } from 'node:crypto';

/**
 * Lowercase, 64 chars. Local transcodes are hashed on their COMPRESSED output,
 * so identical audio dedups regardless of source filename; P2P-synced clips are
 * re-hashed on receipt and verified against the hash the sender claimed before
 * being accepted into the cache.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await webcrypto.subtle.digest('SHA-256', bytes);
  return Buffer.from(digest).toString('hex');
}
