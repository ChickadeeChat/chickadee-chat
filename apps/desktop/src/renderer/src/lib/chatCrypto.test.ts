import { describe, expect, it } from 'vitest';
import { CHAT_MAX_LEN, MAX_CHAT_ID_LEN, SEALED_MAX_LEN, isSpaceKey, sanitizeSealedBox, type ChatBody } from '@chickadee/shared';
import { fromBase64, lineAad, newSpaceKey, openInOrder, openLine, sealLine, spaceLineKey, toBase64 } from './chatCrypto';

const SPACE = 'friday-night-x7k2p';
const aad = lineAad(SPACE, '__space__', 'ua:1', 'user-ada');
const body: ChatBody = { text: 'hello 🔥', replyTo: 'ub:7' };

async function sealed(spaceKey = newSpaceKey()) {
  const key = await spaceLineKey(spaceKey, SPACE);
  return { spaceKey, key, box: await sealLine(key, aad, body) };
}

describe('newSpaceKey', () => {
  it('is 32 random bytes as 43 base64url characters', () => {
    const key = newSpaceKey();
    expect(isSpaceKey(key)).toBe(true);
    expect(newSpaceKey()).not.toBe(key);
  });
});

describe('sealLine / openLine', () => {
  it('round-trips a body, and a box passes the relay shape the server checks', async () => {
    const { key, box } = await sealed();
    expect(sanitizeSealedBox(box)).toBe(box);
    expect(await openLine(key, aad, box)).toStrictEqual(body);
  });

  it('seals the same body to a different box each time', async () => {
    const { key, box } = await sealed();
    expect(await sealLine(key, aad, body)).not.toBe(box);
  });

  it('memoizes the derived key per Space and key', async () => {
    const spaceKey = newSpaceKey();
    expect(spaceLineKey(spaceKey, SPACE)).toBe(spaceLineKey(spaceKey, SPACE));
    expect(spaceLineKey(spaceKey, SPACE)).not.toBe(spaceLineKey(spaceKey, 'other'));
  });

  it('opens to null when the box was tampered with', async () => {
    const { key, box } = await sealed();
    const bytes = fromBase64(box);
    for (const at of [0, 12, bytes.length - 1]) {
      const bad = bytes.slice();
      bad[at] ^= 1;
      expect(await openLine(key, aad, toBase64(bad)), `byte ${at}`).toBeNull();
    }
    expect(await openLine(key, aad, toBase64(bytes.subarray(0, bytes.length - 1)))).toBeNull();
  });

  it('opens to null under another channel, mid, sender or Space in the AAD', async () => {
    const { key, box } = await sealed();
    for (const wrong of [
      lineAad(SPACE, 'general', 'ua:1', 'user-ada'),
      lineAad(SPACE, '__space__', 'ua:2', 'user-ada'),
      lineAad(SPACE, '__space__', 'ua:1', 'user-eve'),
      lineAad('other-space', '__space__', 'ua:1', 'user-ada'),
    ]) {
      expect(await openLine(key, wrong, box)).toBeNull();
    }
  });

  it("opens to null under another Space's key or another Space's derivation", async () => {
    const { spaceKey, box } = await sealed();
    expect(await openLine(await spaceLineKey(newSpaceKey(), SPACE), aad, box)).toBeNull();
    expect(await openLine(await spaceLineKey(spaceKey, 'other-space'), aad, box)).toBeNull();
  });

  it('opens to null for junk, and for a body that fails the line rules', async () => {
    const { key } = await sealed();
    for (const junk of ['', '!!!', 'AAAA', 'A'.repeat(60)]) expect(await openLine(key, aad, junk)).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, { text: '   ' }))).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, 'not a body' as unknown as ChatBody))).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, { text: 'x'.repeat(CHAT_MAX_LEN + 20) }))).toStrictEqual({ text: 'x'.repeat(CHAT_MAX_LEN) });
  });
});

describe('the sealed size bound', () => {
  it('holds the worst body a line may carry', async () => {
    const worst = (n: number) => {
      // Control characters escape to six bytes in JSON, more than any other character the rules let through.
      const candidates = ['\u0001', '"', '\\', '€'];
      const cost = (c: string) => Buffer.byteLength(JSON.stringify(c.repeat(n)));
      return candidates.reduce((a, b) => (cost(b) > cost(a) ? b : a)).repeat(n);
    };
    const worstBody: ChatBody = {
      text: worst(CHAT_MAX_LEN),
      replyTo: worst(MAX_CHAT_ID_LEN),
      image: { hash: 'a'.repeat(64), mime: 'image/webp', width: 4096, height: 4096, sizeBytes: 1024 * 1024 },
    };
    const key = await spaceLineKey(newSpaceKey(), SPACE);
    const box = await sealLine(key, aad, worstBody);
    expect(box.length).toBeLessThanOrEqual(SEALED_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_MAX_LEN - 100);
    expect(sanitizeSealedBox(box)).toBe(box);
  });
});

describe('openInOrder', () => {
  const settle = () => new Promise<void>((resolve) => openInOrder(Promise.resolve(), () => resolve()));
  const later = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

  it('delivers in call order when a later open finishes first', async () => {
    const seen: string[] = [];
    openInOrder(later('first', 30), (v) => seen.push(v));
    openInOrder(Promise.resolve('second'), (v) => seen.push(v));
    openInOrder(later('third', 5), (v) => seen.push(v));
    await settle();
    expect(seen).toEqual(['first', 'second', 'third']);
  });

  it('survives a rejected open and a throwing delivery', async () => {
    const seen: string[] = [];
    const errors = console.error;
    console.error = () => {};
    try {
      openInOrder(Promise.reject(new Error('open failed')), (v) => seen.push(`bad:${String(v)}`));
      openInOrder(Promise.resolve('b'), () => {
        throw new Error('deliver failed');
      });
      openInOrder(Promise.resolve('c'), (v) => seen.push(v));
      await settle();
    } finally {
      console.error = errors;
    }
    expect(seen).toEqual(['c']);
  });
});

describe('the runtime', () => {
  it('derives a shared secret with X25519', async () => {
    const a = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    const b = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    const ab = await crypto.subtle.deriveBits({ name: 'X25519', public: b.publicKey }, a.privateKey, 256);
    const ba = await crypto.subtle.deriveBits({ name: 'X25519', public: a.publicKey }, b.privateKey, 256);
    expect(ab.byteLength).toBe(32);
    expect(new Uint8Array(ab)).toEqual(new Uint8Array(ba));
  });
});
