import { sanitizeChatBody, sanitizeFileOffer, sanitizeRollBody, type ChatBody, type FileOffer, type RollBody } from '@chickadee/shared';
import { signedBy, type Identity } from './identity';
import type { PeerBoxKind, SpaceBoxKind } from './peerBoxes';

/**
 * End-to-end sealing of chat lines, reactions, members' fields and push offers. A Space key rides the invite code and never
 * reaches a server, which relays and buffers only the `box` this makes.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const IV_BYTES = 12;
const TAG_BYTES = 16;

export const toBase64 = (bytes: Uint8Array): string => bytes.toBase64();
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.fromBase64(text);

export function newSpaceKey(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const lineKeys = new Map<string, Promise<CryptoKey>>();

/** One HKDF per purpose, each its own `info`, so a second key can come from the same Space key. */
function deriveKey(spaceKey: string, info: string, algorithm: AesKeyGenParams | HmacKeyGenParams, usages: KeyUsage[]): Promise<CryptoKey> {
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

/** What the box is bound to, so the server can neither move a line to another channel nor give it another sender. `channel` is SPACE_CHAT_KEY or the room slug; `kind` keeps a roll's box from passing as a line. */
export function lineAad(spaceId: string, channel: string, mid: string, userId: string, kind: 'line' | 'roll' = 'line'): string {
  return JSON.stringify([kind, spaceId, channel, mid, userId]);
}

/** Its own tag, so the server cannot relay a reaction's box as a line of the same `mid`. */
export function reactionAad(spaceId: string, room: string, mid: string, userId: string): string {
  return JSON.stringify(['reaction', spaceId, room, mid, userId]);
}

/** Standard base64 of iv || ciphertext || tag. */
async function encryptBytes(key: CryptoKey, aad: string, plain: Uint8Array<ArrayBuffer>): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, plain));
  const box = new Uint8Array(IV_BYTES + sealed.length);
  box.set(iv);
  box.set(sealed, IV_BYTES);
  return toBase64(box);
}

/** Throws for anything that is not a box this key sealed for this AAD. */
async function decryptBytes(key: CryptoKey, aad: string, box: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = fromBase64(box);
  if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error('short box');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES), additionalData: encoder.encode(aad) }, key, bytes.subarray(IV_BYTES));
  return new Uint8Array(plain);
}

export const sealLine = (key: CryptoKey, aad: string, body: ChatBody | RollBody): Promise<string> => encryptBytes(key, aad, encoder.encode(JSON.stringify(body)));

/** Null for anything that is not a box this key sealed for this AAD; what opens is still peer input, so it passes `sanitize`. */
async function openJson<T, V>(key: CryptoKey, aad: string, box: string, sanitize: (value: V) => T | null): Promise<T | null> {
  try {
    return sanitize(JSON.parse(decoder.decode(await decryptBytes(key, aad, box))));
  } catch {
    return null;
  }
}

export const openLine = (key: CryptoKey, aad: string, box: string): Promise<ChatBody | null> => openJson(key, aad, box, sanitizeChatBody);

export const openRollBox = (key: CryptoKey, aad: string, box: string): Promise<RollBody | null> => openJson(key, aad, box, sanitizeRollBody);

/** A member's box is bound to its kind, Space and member, so the server can neither hand one member's box to another nor pass one kind off as another. */
export function peerAad(kind: PeerBoxKind, spaceId: string, userId: string): string {
  return JSON.stringify([kind, spaceId, userId]);
}

/** A Space field's box is bound to its kind and Space, and a room's to its room, so the server can move none to another. */
export function spaceAad(kind: SpaceBoxKind | 'room', spaceId: string, roomId?: string): string {
  return JSON.stringify(roomId === undefined ? [kind, spaceId] : [kind, spaceId, roomId]);
}

export const sealBytes = encryptBytes;

/** Null for anything that is not a box this key sealed for this AAD; what opens is still peer input. */
export async function openBytes(key: CryptoKey, aad: string, box: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    return await decryptBytes(key, aad, box);
  } catch {
    return null;
  }
}

/** A push offer's box is bound to its two ends, so the server can neither re-attribute it nor hand it to someone else. */
export function offerAad(spaceId: string, transferId: string, fromUserId: string, toUserId: string): string {
  return JSON.stringify(['file-offer', spaceId, transferId, fromUserId, toUserId]);
}

export const sealOfferBox = (key: CryptoKey, aad: string, offer: FileOffer): Promise<string> => encryptBytes(key, aad, encoder.encode(JSON.stringify(offer)));

/** What opens passes `sanitizeFileOffer`. */
export const openOfferBox = (key: CryptoKey, aad: string, box: string): Promise<FileOffer | null> => openJson(key, aad, box, sanitizeFileOffer);

// Whispers. Each client publishes an X25519 key on its whisper-state mirror, MAC'd
// under a key only Space members hold and signed by its identity, so a server can
// neither read a whisper nor hand a sender a key of its own for a recipient, and
// a holder of the Space key cannot publish one for another member. A
// whisper is sealed once under a one-off key, which is wrapped for each recipient
// SESSION (a member may be connected twice) under that pair's shared secret.

const macKeys = new Map<string, Promise<CryptoKey>>();

function spaceMacKey(spaceKey: string, spaceId: string): Promise<CryptoKey> {
  const id = `${spaceId}\n${spaceKey}`;
  let key = macKeys.get(id);
  if (!key) {
    key = deriveKey(spaceKey, `chickadee/whisper-key-mac/v1:${spaceId}`, { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign', 'verify']);
    macKeys.set(id, key);
  }
  return key;
}

/** One key pair per app run: nothing about a whisper outlives it but the log each side keeps. */
let identity: Promise<{ pair: CryptoKeyPair; published: string }> | undefined;

function ownIdentity(): Promise<{ pair: CryptoKeyPair; published: string }> {
  identity ??= (async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])) as CryptoKeyPair;
    return { pair, published: toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
  })();
  return identity;
}

const macInput = (userId: string, pub: string): Uint8Array<ArrayBuffer> => encoder.encode(JSON.stringify([userId, pub]));
const signedInput = (spaceId: string, userId: string, pub: string): string => JSON.stringify(['chickadee/whisper-key/v1', spaceId, userId, pub]);

/** `<public key>.<MAC>.<signature>`, what whisper-state carries: the MAC proves we hold the Space key, the signature who we are. */
export async function publishedWhisperKey(spaceKey: string, spaceId: string, me: Identity): Promise<string> {
  const { published: pub } = await ownIdentity();
  const mac = await crypto.subtle.sign('HMAC', await spaceMacKey(spaceKey, spaceId), macInput(me.userId, pub));
  return `${pub}.${toBase64(new Uint8Array(mac))}.${await me.sign(signedInput(spaceId, me.userId, pub))}`;
}

const verified = new Map<string, Promise<CryptoKey | null>>();

/** The public key a member published, or null unless it was MAC'd under this Space's key and signed by this userId. Fields past the third are a later format's. */
export function verifiedWhisperKey(spaceKey: string, spaceId: string, userId: string, published: string): Promise<CryptoKey | null> {
  const id = `${spaceId}\n${userId}\n${spaceKey}\n${published}`;
  let key = verified.get(id);
  if (!key) {
    key = (async () => {
      try {
        const [pub, mac, signature] = published.split('.');
        if (!pub || !mac || !signature) return null;
        if (!(await crypto.subtle.verify('HMAC', await spaceMacKey(spaceKey, spaceId), fromBase64(mac), macInput(userId, pub)))) return null;
        if (!(await signedBy(userId, signedInput(spaceId, userId, pub), signature))) return null;
        return await crypto.subtle.importKey('raw', fromBase64(pub), { name: 'X25519' }, true, []);
      } catch {
        return null;
      }
    })();
    verified.set(id, key);
  }
  return key;
}

/** Whether `spaceKey` is the one these members hold, by their whisper keys' MACs; null when none publishes one. */
export async function keyMatchesMembers(spaceKey: string, spaceId: string, members: { userId: string; whisperKey: string }[]): Promise<boolean | null> {
  const published = members.filter((m) => m.whisperKey);
  if (published.length === 0) return null;
  const keys = await Promise.all(published.map((m) => verifiedWhisperKey(spaceKey, spaceId, m.userId, m.whisperKey)));
  return keys.some(Boolean);
}

const pairKeys = new Map<string, Promise<CryptoKey>>();

/** The key two members share for one purpose; the same from either end. */
function pairKey(purpose: 'whisper-wrap' | 'handshake', spaceId: string, theirPublic: CryptoKey, theirPublished: string): Promise<CryptoKey> {
  const id = `${purpose}\n${spaceId}\n${theirPublished}`;
  let key = pairKeys.get(id);
  if (!key) {
    key = (async () => {
      const { pair } = await ownIdentity();
      const secret = await crypto.subtle.deriveBits({ name: 'X25519', public: theirPublic }, pair.privateKey, 256);
      const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(`chickadee/${purpose}/v1:${spaceId}`) },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
    })();
    pairKeys.set(id, key);
  }
  return key;
}

/** What the box is bound to: the sorted `to` means the server cannot fork a thread by changing who a whisper names. */
export function whisperAad(spaceId: string, mid: string, senderUserId: string, to: readonly string[], kind: 'whisper' | 'whisper-roll' = 'whisper'): string {
  return JSON.stringify([kind, spaceId, mid, senderUserId, [...to].sort()]);
}

/** A Space move is bound to the Space it leaves and the owner who sealed it. */
export function moveAad(spaceId: string, mid: string, ownerUserId: string): string {
  return JSON.stringify(['space-move', spaceId, mid, ownerUserId]);
}

/** What a wrapped key is bound to: one session, so a key cannot be moved to another connection's slot. */
export function wrapAad(spaceId: string, mid: string, recipientSessionId: string): string {
  return JSON.stringify(['wrap', spaceId, mid, recipientSessionId]);
}

export interface WhisperPeer {
  key: CryptoKey;
  /** The published string `key` was verified from: it names the pair's shared secret. */
  published: string;
}

/** `box` is the body under a fresh key, and `keys` that key wrapped for each recipient session. */
export async function sealWhisper(
  spaceId: string,
  mid: string,
  aad: string,
  body: object,
  recipients: readonly (WhisperPeer & { sessionId: string })[],
): Promise<{ box: string; keys: Record<string, string> }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const box = await encryptBytes(await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']), aad, encoder.encode(JSON.stringify(body)));
  const keys: Record<string, string> = {};
  for (const r of recipients) keys[r.sessionId] = await encryptBytes(await pairKey('whisper-wrap', spaceId, r.key, r.published), wrapAad(spaceId, mid, r.sessionId), raw);
  return { box, keys };
}

/** What `sealWhisper` sealed, still unchecked peer input; null for a box not wrapped for this session, or sealed by anyone but `sender` to this `aad`. */
export async function openWrapped(
  spaceId: string,
  mid: string,
  aad: string,
  box: string,
  keys: Record<string, string>,
  selfSessionId: string,
  sender: WhisperPeer,
): Promise<unknown> {
  try {
    if (!Object.hasOwn(keys, selfSessionId)) return null;
    const raw = await decryptBytes(await pairKey('whisper-wrap', spaceId, sender.key, sender.published), wrapAad(spaceId, mid, selfSessionId), keys[selfSessionId]!);
    if (raw.length !== 32) return null;
    return JSON.parse(decoder.decode(await decryptBytes(await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']), aad, box)));
  } catch {
    return null;
  }
}

/** A call handshake box is bound to its type, request and both sessions: the pair key outlives a reconnect, so this stops the server replaying an old session's box into a new one. `requestId` is '' for the call mesh. */
export function handshakeAad(spaceId: string, type: string, requestId: string, fromSessionId: string, toSessionId: string): string {
  return JSON.stringify(['handshake', spaceId, type, requestId, fromSessionId, toSessionId]);
}

export async function sealHandshake(spaceId: string, peer: WhisperPeer, aad: string, payload: object): Promise<string> {
  return encryptBytes(await pairKey('handshake', spaceId, peer.key, peer.published), aad, encoder.encode(JSON.stringify(payload)));
}

/** What `sealHandshake` sealed, still unchecked peer input; null for anything that does not open under this `aad`. */
export async function openHandshake(spaceId: string, peer: WhisperPeer, aad: string, box: string): Promise<unknown> {
  try {
    return JSON.parse(decoder.decode(await decryptBytes(await pairKey('handshake', spaceId, peer.key, peer.published), aad, box)));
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

const keyedChains = new Map<string, Promise<void>>();

/** `openInOrder` with one chain per `key`, so one peer's slow open holds back only its own; a key's entry goes once its chain settles with nothing behind it. */
export function openInOrderBy<T>(key: string, work: Promise<T>, deliver: (value: T) => void): void {
  const chain: Promise<void> = (keyedChains.get(key) ?? Promise.resolve())
    .then(() => work)
    .then(deliver)
    .catch((e: unknown) => console.error('delivery failed', e))
    .then(() => {
      if (keyedChains.get(key) === chain) keyedChains.delete(key);
    });
  keyedChains.set(key, chain);
}
