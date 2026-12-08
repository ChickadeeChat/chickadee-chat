import { describe, expect, it } from 'vitest';
import {
  CHAT_MAX_LEN,
  MAX_CHAT_ID_LEN,
  MAX_CHAT_REV,
  MAX_WHISPER_RECIPIENTS,
  sanitizeChatId,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGE_DIM,
  sanitizeChatImage,
  sanitizeChatBody,
  sanitizeWhisperKey,
  sanitizeWhisperKeys,
} from './chatSanitize';

describe('sanitizeChatId', () => {
  it('clamps a valid id', () => {
    expect(sanitizeChatId('user-1:42')).toBe('user-1:42');
    expect(sanitizeChatId('  user-1:42  ')).toBe('user-1:42');
    expect(sanitizeChatId('x'.repeat(MAX_CHAT_ID_LEN + 20))).toHaveLength(MAX_CHAT_ID_LEN);
  });

  it('returns undefined (not "") for absent/empty/non-string values', () => {
    // The receiver distinguishes "no id" from a real one, so an empty result
    // must not become a falsy-but-present ''.
    expect(sanitizeChatId(undefined)).toBeUndefined();
    expect(sanitizeChatId('')).toBeUndefined();
    expect(sanitizeChatId('   ')).toBeUndefined();
    expect(sanitizeChatId(42)).toBeUndefined();
    expect(sanitizeChatId({ mid: 'x' })).toBeUndefined();
  });
});

describe('sanitizeChatImage', () => {
  const hash = 'a'.repeat(64);
  const valid = { hash, mime: 'image/webp', width: 800, height: 600, sizeBytes: 40_000 };

  it('accepts a well-formed meta for both allowed mimes', () => {
    expect(sanitizeChatImage(valid)).toEqual(valid);
    expect(sanitizeChatImage({ ...valid, mime: 'image/gif' })).not.toBeNull();
  });

  it('rejects mimes outside the two-entry allowlist', () => {
    for (const mime of ['image/png', 'image/jpeg', 'image/svg+xml', 'text/html', '', null]) {
      expect(sanitizeChatImage({ ...valid, mime })).toBeNull();
    }
  });

  it('rejects a malformed hash so it can never become a cache filename', () => {
    expect(sanitizeChatImage({ ...valid, hash: '../../etc/passwd' })).toBeNull();
    expect(sanitizeChatImage({ ...valid, hash: hash.toUpperCase() })).toBeNull();
    expect(sanitizeChatImage({ ...valid, hash: hash.slice(0, 63) })).toBeNull();
  });

  it('bounds the dimensions at and past the limit', () => {
    expect(sanitizeChatImage({ ...valid, width: MAX_CHAT_IMAGE_DIM })).not.toBeNull();
    expect(sanitizeChatImage({ ...valid, height: MAX_CHAT_IMAGE_DIM })).not.toBeNull();
    expect(sanitizeChatImage({ ...valid, width: MAX_CHAT_IMAGE_DIM + 1 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, height: 0 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, width: -1 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, width: 12.5 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, width: '800' })).toBeNull();
  });

  it('bounds sizeBytes at and past the limit', () => {
    expect(sanitizeChatImage({ ...valid, sizeBytes: MAX_CHAT_IMAGE_BYTES })).not.toBeNull();
    expect(sanitizeChatImage({ ...valid, sizeBytes: MAX_CHAT_IMAGE_BYTES + 1 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, sizeBytes: 0 })).toBeNull();
    expect(sanitizeChatImage({ ...valid, sizeBytes: Number.NaN })).toBeNull();
  });

  it('returns null rather than throwing, so a caller can spread the image away and keep the message', () => {
    for (const bad of [undefined, null, 'x', 42, [], {}]) {
      expect(sanitizeChatImage(bad)).toBeNull();
    }
  });

  it('drops unknown extra fields rather than relaying them', () => {
    expect(sanitizeChatImage({ ...valid, evil: '<script>' })).toEqual(valid);
  });
});

describe('sanitizeChatBody', () => {
  const image = { hash: 'a'.repeat(64), mime: 'image/webp', width: 800, height: 600, sizeBytes: 40_000 };

  it('keeps text, reply and image, by the rules a line is held to', () => {
    expect(sanitizeChatBody({ text: '  hi  ', replyTo: 'm1', image, evil: 1 })).toStrictEqual({ text: 'hi', replyTo: 'm1', image });
    expect(sanitizeChatBody({ text: 'x'.repeat(CHAT_MAX_LEN + 9) })?.text).toHaveLength(CHAT_MAX_LEN);
    expect(sanitizeChatBody({ text: '', image })).toStrictEqual({ text: '', image });
    expect(sanitizeChatBody({ text: 'hi', at: 1_794_600_000_000 })).toStrictEqual({ text: 'hi', at: 1_794_600_000_000 });
    for (const at of [0, -1, 1.5, '1794600000000', Number.MAX_SAFE_INTEGER + 2]) expect(sanitizeChatBody({ text: 'hi', at }), String(at)).toStrictEqual({ text: 'hi' });
  });

  it('keeps a revision only as a bounded positive integer', () => {
    expect(sanitizeChatBody({ text: 'hi', rev: 2 })).toStrictEqual({ text: 'hi', rev: 2 });
    for (const rev of [0, -1, 1.5, '2', MAX_CHAT_REV + 1]) expect(sanitizeChatBody({ text: 'hi', rev })).toStrictEqual({ text: 'hi' });
  });

  it('keeps the voiced flag only as a literal true', () => {
    expect(sanitizeChatBody({ text: 'hi', voiced: true })).toStrictEqual({ text: 'hi', voiced: true });
    for (const voiced of [1, 'true', false, {}]) expect(sanitizeChatBody({ text: 'hi', voiced })).toStrictEqual({ text: 'hi' });
  });

  it('reduces a deletion to its revision, and needs one', () => {
    expect(sanitizeChatBody({ text: 'gone', replyTo: 'm1', image, rev: 3, deleted: true })).toStrictEqual({ text: '', rev: 3, deleted: true });
    expect(sanitizeChatBody({ text: 'gone', deleted: true })).toBeNull();
  });

  it('is null with neither text nor a usable image, and for anything that is not an object', () => {
    expect(sanitizeChatBody({ text: '  ', image: { ...image, width: 0 } })).toBeNull();
    for (const bad of [undefined, null, 'hi', 42, []]) expect(sanitizeChatBody(bad)).toBeNull();
  });
});

describe('sanitizeWhisperKey', () => {
  const key = `${'A'.repeat(43)}=.${'B'.repeat(43)}=.${'s'.repeat(86)}`;

  it('is two 32-byte values in standard base64, then a 64-byte base64url signature', () => {
    // 32 bytes encode to 43 characters and one pad.
    expect(btoa(String.fromCharCode(...new Uint8Array(32).fill(255)))).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(sanitizeWhisperKey(key)).toBe(key);
  });

  it('keeps a later field after the signature', () => {
    expect(sanitizeWhisperKey(`${key}.later`)).toBe(`${key}.later`);
  });

  it('is empty for the old two-field shape, an over-long value and anything else', () => {
    const old = `${'A'.repeat(43)}=.${'B'.repeat(43)}=`;
    for (const bad of [undefined, 42, '', 'A'.repeat(43), old, key.replace('.', ','), key.slice(0, -1), `${key}A`, `${key}.${'x'.repeat(512)}`, `${'A'.repeat(43)}-.${'B'.repeat(43)}=.${'s'.repeat(86)}`]) {
      expect(sanitizeWhisperKey(bad)).toBe('');
    }
  });
});

describe('sanitizeWhisperKeys', () => {
  const wrapped = 'C'.repeat(80);

  it('keeps session id -> wrapped key entries, dropping a bad one alone', () => {
    expect(sanitizeWhisperKeys({ s1: wrapped, s2: 'short', s3: 7, s4: `${'D'.repeat(78)}==` })).toStrictEqual({ s1: wrapped, s4: `${'D'.repeat(78)}==` });
  });

  it('is null when nothing is usable, and for anything that is not an object', () => {
    expect(sanitizeWhisperKeys({})).toBeNull();
    expect(sanitizeWhisperKeys({ s1: 'x' })).toBeNull();
    for (const bad of [undefined, null, 'x', 7, [wrapped]]) expect(sanitizeWhisperKeys(bad)).toBeNull();
  });

  it('holds at most two entries per possible recipient', () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`s${i}`, wrapped]));
    expect(Object.keys(sanitizeWhisperKeys(many)!)).toHaveLength(2 * MAX_WHISPER_RECIPIENTS);
  });

  // JSON.parse makes "__proto__" an own key; assigning it to the plain `out` hits the prototype setter instead.
  it('drops a "__proto__" session id uncounted, so a map holding only that one comes back null', () => {
    expect(sanitizeWhisperKeys(JSON.parse(`{"__proto__":"${wrapped}"}`))).toBeNull();
  });
});
