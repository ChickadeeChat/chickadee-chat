import { sanitizeChatBody, type ChatBody } from '@chickadee/shared';

/**
 * End-to-end sealing of chat lines. A Space key rides the invite code and never
 * reaches a server, which relays and buffers only the `box` this makes.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const IV_BYTES = 12;
const TAG_BYTES = 16;

// The TypeScript lib has no Uint8Array.toBase64/fromBase64 yet.
export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function newSpaceKey(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const lineKeys = new Map<string, Promise<CryptoKey>>();

/** One HKDF per purpose, each its own `info`, so a second key can come from the same Space key. */
function deriveKey(spaceKey: string, info: string, algorithm: AesKeyGenParams, usages: KeyUsage[]): Promise<CryptoKey> {
  const ikm = fromBase64(spaceKey.replaceAll('-', '+').replaceAll('_', '/'));
  return crypto.subtle
    .importKey('raw', ikm, 'HKDF', false, ['deriveKey'])
    .then((base) =>
      crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(info) }, base, algorithm, false, usages),
    );
}

/** Memoized: every line of a Space opens under the same key, and a derive costs two async hops. */
export function spaceLineKey(spaceKey: string, spaceId: string): Promise<CryptoKey> {
  const id = `${spaceId}\n${spaceKey}`;
  let key = lineKeys.get(id);
  if (!key) {
    key = deriveKey(spaceKey, `chickadee/chat-line/v1:${spaceId}`, { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
    lineKeys.set(id, key);
  }
  return key;
}

/** What the box is bound to, so the server can neither move a line to another channel nor give it another sender. `channel` is SPACE_CHAT_KEY or the room slug. */
export function lineAad(spaceId: string, channel: string, mid: string, userId: string): string {
  return JSON.stringify(['line', spaceId, channel, mid, userId]);
}

/** Standard base64 of iv || ciphertext || tag. */
export async function sealLine(key: CryptoKey, aad: string, body: ChatBody): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, encoder.encode(JSON.stringify(body))));
  const box = new Uint8Array(IV_BYTES + sealed.length);
  box.set(iv);
  box.set(sealed, IV_BYTES);
  return toBase64(box);
}

/** Null for anything that is not a box this key sealed for this AAD; what it holds is still peer input, so it passes the line rules again. */
export async function openLine(key: CryptoKey, aad: string, box: string): Promise<ChatBody | null> {
  try {
    const bytes = fromBase64(box);
    if (bytes.length < IV_BYTES + TAG_BYTES) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: encoder.encode(aad) }, key, bytes.subarray(IV_BYTES));
    return sanitizeChatBody(JSON.parse(decoder.decode(plain)));
  } catch {
    return null;
  }
}

let delivered: Promise<void> = Promise.resolve();

/** Opens finish out of order, and a line shown before an earlier one it replies to reads wrong; one chain keeps wire order. A rejected `work` skips its delivery and leaves the chain alive. */
export function openInOrder<T>(work: Promise<T>, deliver: (value: T) => void): void {
  delivered = delivered
    .then(() => work)
    .then(deliver)
    .catch((e: unknown) => console.error('chat delivery failed', e));
}
