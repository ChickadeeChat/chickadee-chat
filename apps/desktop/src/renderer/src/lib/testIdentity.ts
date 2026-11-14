import { identityOf, type Identity } from './identity';

export async function newIdentity(): Promise<Identity & { seed: string }> {
  const jwk = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])).privateKey);
  return { ...identityOf(jwk.x!, jwk.d!), seed: jwk.d! };
}

/** `count` identities in ascending userId order, so tests that sort members by userId see them in the order they name them. */
export async function orderedIdentities(count: number): Promise<Awaited<ReturnType<typeof newIdentity>>[]> {
  return (await Promise.all(Array.from({ length: count }, newIdentity))).sort((a, b) => (a.userId < b.userId ? -1 : 1));
}
