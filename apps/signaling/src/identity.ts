import { createPublicKey, verify } from 'node:crypto';
import { isIdentityKey, joinProofMessage } from '@chickadee/shared';

/** Whether `sig` is `userId`'s signature over `message`; synchronous, so a join stays one handler call. */
export function signedBy(userId: string, message: string, sig: string): boolean {
  if (!isIdentityKey(userId) || !sig) return false;
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: userId }, format: 'jwk' });
    return verify(null, Buffer.from(message), key, Buffer.from(sig, 'base64url'));
  } catch {
    return false;
  }
}

/** Whether `proof` is `userId`'s signature over this socket's challenge. */
export function provesIdentity(p: { userId: string; proof: string; nonce: string; host: string; spaceId: string }): boolean {
  return signedBy(p.userId, joinProofMessage(p.nonce, p.host, p.spaceId), p.proof);
}
