import { createPublicKey, verify } from 'node:crypto';
import { isIdentityKey, joinProofMessage } from '@chickadee/shared';

/** Whether `proof` is `userId`'s signature over this socket's challenge; synchronous, so a join stays one handler call. */
export function provesIdentity(p: { userId: string; proof: string; nonce: string; host: string; spaceId: string }): boolean {
  if (!isIdentityKey(p.userId) || !p.proof) return false;
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: p.userId }, format: 'jwk' });
    return verify(null, Buffer.from(joinProofMessage(p.nonce, p.host, p.spaceId)), key, Buffer.from(p.proof, 'base64url'));
  } catch {
    return false;
  }
}
