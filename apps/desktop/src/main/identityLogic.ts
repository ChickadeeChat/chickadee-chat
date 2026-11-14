import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { isIdentityKey } from '@chickadee/shared';

export interface IdentityPair {
  userId: string;
  identitySeed: string;
}

/** A fresh Ed25519 identity: the JWK `x` is the userId, `d` the key that signs as it. */
export function mintIdentity(): IdentityPair {
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  return { userId: jwk.x!, identitySeed: jwk.d! };
}

/** Whether `identitySeed` is the private half of `userId`, derived again from the seed rather than trusted from the file. */
export function isIdentityPair(userId: string, identitySeed: string): boolean {
  if (!isIdentityKey(userId) || !isIdentityKey(identitySeed)) return false;
  try {
    const key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: identitySeed, x: userId }, format: 'jwk' });
    return createPublicKey(key).export({ format: 'jwk' }).x === userId;
  } catch {
    return false;
  }
}
