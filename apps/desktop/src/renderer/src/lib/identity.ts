import { readSetting } from './settings';

// A userId is a raw Ed25519 public key in base64url, and `identitySeed` its private half (the JWK `d`), so whatever
// it signs (a join, a published whisper key) anyone can check against the userId alone.

const encoder = new TextEncoder();
const toBase64Url = (bytes: Uint8Array): string => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.fromBase64(text, { alphabet: 'base64url' });

export interface Identity {
  userId: string;
  /** Our base64url signature over `message`. */
  sign: (message: string) => Promise<string>;
}

/** Signs as `userId` with `key`; the key is imported on the first signature, non-extractable. */
export function identityOf(userId: string, key: string): Identity {
  let signing: Promise<CryptoKey> | undefined;
  return {
    userId,
    sign: async (message) => {
      signing ??= crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: userId, d: key }, 'Ed25519', false, ['sign']);
      return toBase64Url(new Uint8Array(await crypto.subtle.sign('Ed25519', await signing, encoder.encode(message))));
    },
  };
}

let mine: Identity | undefined;

/** This install's identity, read once: importing a move file restarts the app. */
export function myIdentity(): Identity {
  mine ??= identityOf(readSetting('userId'), readSetting('identitySeed'));
  return mine;
}

/** Whether `signature` is `userId`'s over `message`; false for anything that is not, a malformed userId included. */
export async function signedBy(userId: string, message: string, signature: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', fromBase64Url(userId), 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, fromBase64Url(signature), encoder.encode(message));
  } catch {
    return false;
  }
}

/** Whether `key` signs as `userId`, checked by signing: a move file is adopted only when it does. */
export async function isIdentityPair(userId: string, key: string): Promise<boolean> {
  const probe = 'chickadee/identity-check';
  try {
    return await signedBy(userId, probe, await identityOf(userId, key).sign(probe));
  } catch {
    return false;
  }
}
