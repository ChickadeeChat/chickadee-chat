import { describe, expect, it } from 'vitest';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_AVATAR_DATA_URL_LEN,
  MAX_BANNER_DATA_URL_LEN,
  sanitizeAvatarDataUrl,
  sanitizeBannerDataUrl,
  clampString,
  clampName,
  SEALED_MAX_LEN,
  wireCap,
  sanitizeSealedBox,
  isSpaceKey,
  MAX_LINK_URL_LEN,
  sanitizeExternalUrl,
  sanitizeAccentColor,
  sanitizeUiAccentColor,
  MAX_PERSON_LIST,
  sanitizePersonList,
  MAX_CAPS,
  sanitizeCaps,
  sanitizeContentHash,
  MAX_SOUNDBOARD_FETCH_HASHES,
  sanitizeContentHashes,
} from './sanitize';
import { MAX_CHAT_IMAGE_FETCH_HASHES } from './chatSanitize';
import { clampGraphemes } from './text';

const tinyPng = `data:image/png;base64,${'A'.repeat(64)}`;
const RLO = String.fromCharCode(0x202e);
const ZWJ = String.fromCharCode(0x200d);
const FAMILY = ['\u{1F468}', '\u{1F469}', '\u{1F467}'].join(ZWJ);

describe('sanitizeAvatarDataUrl', () => {
  it('accepts a base64 PNG/JPEG/WebP data URL', () => {
    expect(sanitizeAvatarDataUrl(tinyPng)).toBe(tinyPng);
    expect(sanitizeAvatarDataUrl('data:image/jpeg;base64,AAAA')).not.toBeNull();
    expect(sanitizeAvatarDataUrl('data:image/webp;base64,AAAA')).not.toBeNull();
  });

  it('rejects non-image and script-capable payloads', () => {
    expect(sanitizeAvatarDataUrl('data:image/svg+xml;base64,AAAA')).toBeNull();
    expect(sanitizeAvatarDataUrl('data:image/gif;base64,AAAA')).toBeNull();
    expect(sanitizeAvatarDataUrl('data:text/html;base64,AAAA')).toBeNull();
    expect(sanitizeAvatarDataUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeAvatarDataUrl('https://example.com/a.png')).toBeNull();
  });

  it('rejects payloads with non-base64 characters', () => {
    expect(sanitizeAvatarDataUrl('data:image/png;base64,AA<script>')).toBeNull();
  });

  it('rejects over-size payloads and non-strings', () => {
    const huge = `data:image/png;base64,${'A'.repeat(MAX_AVATAR_DATA_URL_LEN)}`;
    expect(sanitizeAvatarDataUrl(huge)).toBeNull();
    expect(sanitizeAvatarDataUrl(null)).toBeNull();
    expect(sanitizeAvatarDataUrl(42)).toBeNull();
    expect(sanitizeAvatarDataUrl({})).toBeNull();
  });
});

describe('sanitizeBannerDataUrl', () => {
  it('accepts a valid image data URL and honors the larger banner cap', () => {
    expect(sanitizeBannerDataUrl(tinyPng)).toBe(tinyPng);
    const betweenCaps = `data:image/webp;base64,${'A'.repeat(MAX_AVATAR_DATA_URL_LEN + 1024)}`;
    expect(betweenCaps.length).toBeLessThanOrEqual(MAX_BANNER_DATA_URL_LEN);
    expect(sanitizeBannerDataUrl(betweenCaps)).toBe(betweenCaps);
  });

  it('rejects over-cap banners and non-images', () => {
    const huge = `data:image/webp;base64,${'A'.repeat(MAX_BANNER_DATA_URL_LEN)}`;
    expect(sanitizeBannerDataUrl(huge)).toBeNull();
    expect(sanitizeBannerDataUrl('data:image/svg+xml;base64,AAAA')).toBeNull();
  });
});

describe('clampString', () => {
  it('trims and caps strings', () => {
    expect(clampString('  hello  ', 10)).toBe('hello');
    expect(clampString('abcdef', 3)).toBe('abc');
  });

  it('returns "" for non-strings', () => {
    expect(clampString(undefined, 5)).toBe('');
    expect(clampString(123, 5)).toBe('');
    expect(clampString(['x'], 5)).toBe('');
  });
});

describe('clampName', () => {
  it('turns a control character into a space', () => {
    expect(clampName('a' + String.fromCharCode(10) + 'b', 32)).toBe('a b');
  });

  it('removes a bidi control', () => {
    expect(clampName('evil' + RLO + 'txt.exe', 32)).toBe('eviltxt.exe');
  });

  it('caps after stripping', () => {
    expect(clampName(RLO + 'x'.repeat(40), 32)).toBe('x'.repeat(32));
  });

  it('keeps a ZWJ emoji intact', () => {
    expect(clampName(FAMILY, 32)).toBe(FAMILY);
  });

  it('returns "" for non-strings', () => {
    expect(clampName(undefined, 5)).toBe('');
    expect(clampName(7, 5)).toBe('');
  });
});

describe('clampGraphemes bidi', () => {
  it('removes a bidi control and keeps a ZWJ emoji', () => {
    expect(clampGraphemes('hi' + RLO + 'there ' + FAMILY, 20)).toBe('hithere ' + FAMILY);
  });
});

describe('sanitizeExternalUrl', () => {
  it('accepts http and https', () => {
    expect(sanitizeExternalUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(sanitizeExternalUrl('http://example.com')).toBe('http://example.com/');
    expect(sanitizeExternalUrl('  https://example.com/b  ')).toBe('https://example.com/b');
  });

  it('rejects every other scheme', () => {
    // The main-process allowlist never sees these: Chromium handles an in-page
    // javascript:/data: href in the renderer, so this is the only gate.
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('JavaScript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,<script>')).toBeNull();
    expect(sanitizeExternalUrl('file:///C:/Windows/System32')).toBeNull();
    expect(sanitizeExternalUrl('ms-msdt:/id')).toBeNull();
    expect(sanitizeExternalUrl('smb://host/share')).toBeNull();
  });

  it('rejects a user name or password before the host', () => {
    expect(sanitizeExternalUrl('https://www.google.com@evil.example/login')).toBeNull();
    expect(sanitizeExternalUrl('https://user:pass@example.com/')).toBeNull();
  });

  it('rejects unparseable, protocol-relative, empty and over-long values', () => {
    expect(sanitizeExternalUrl('//example.com')).toBeNull();
    expect(sanitizeExternalUrl('example.com')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
    expect(sanitizeExternalUrl('   ')).toBeNull();
    expect(sanitizeExternalUrl(null)).toBeNull();
    expect(sanitizeExternalUrl(`https://example.com/${'a'.repeat(MAX_LINK_URL_LEN)}`)).toBeNull();
  });
});

describe('sanitizeAccentColor', () => {
  it('passes valid #rrggbb through lowercased', () => {
    expect(sanitizeAccentColor('#A1B2C3')).toBe('#a1b2c3');
    expect(sanitizeAccentColor('#ffffff')).toBe('#ffffff');
  });

  it('maps unset and invalid values to "" (auto color)', () => {
    expect(sanitizeAccentColor('')).toBe('');
    expect(sanitizeAccentColor('#fff')).toBe('');
    expect(sanitizeAccentColor('red')).toBe('');
    expect(sanitizeAccentColor('#a1b2c3; background:url(x)')).toBe('');
    expect(sanitizeAccentColor(null)).toBe('');
  });
});

describe('sanitizeUiAccentColor', () => {
  it('passes valid #rrggbb through lowercased', () => {
    expect(sanitizeUiAccentColor('#A1B2C3')).toBe('#a1b2c3');
    expect(sanitizeUiAccentColor('#ff6700')).toBe('#ff6700');
  });

  it('maps unset and invalid values to null', () => {
    expect(sanitizeUiAccentColor('')).toBeNull();
    expect(sanitizeUiAccentColor('#fff')).toBeNull();
    expect(sanitizeUiAccentColor('blue')).toBeNull();
    expect(sanitizeUiAccentColor(null)).toBeNull();
    expect(sanitizeUiAccentColor(undefined)).toBeNull();
  });
});

describe('sanitizePersonList', () => {
  it('passes a normal list through', () => {
    expect(sanitizePersonList([{ userId: 'u1', displayName: 'Alice' }])).toEqual([
      { userId: 'u1', displayName: 'Alice' },
    ]);
  });

  it('returns [] for non-arrays', () => {
    expect(sanitizePersonList(undefined)).toEqual([]);
    expect(sanitizePersonList('u1')).toEqual([]);
    expect(sanitizePersonList({ userId: 'u1' })).toEqual([]);
  });

  it('drops malformed entries and empty userIds, tolerates missing names', () => {
    expect(
      sanitizePersonList([null, 42, {}, { userId: '' }, { userId: '  ' }, { userId: 'u2' }, { userId: 'u3', displayName: 7 }]),
    ).toEqual([
      { userId: 'u2', displayName: '' },
      { userId: 'u3', displayName: '' },
    ]);
  });

  it('clamps over-long ids/names', () => {
    const [entry] = sanitizePersonList([{ userId: 'x'.repeat(500), displayName: 'y'.repeat(500) }]);
    expect(entry!.userId).toHaveLength(MAX_ID_LEN);
    expect(entry!.displayName).toHaveLength(MAX_DISPLAY_NAME_LEN);
  });

  it('de-duplicates by userId (first wins) and caps the list length', () => {
    expect(
      sanitizePersonList([
        { userId: 'u1', displayName: 'first' },
        { userId: 'u1', displayName: 'second' },
      ]),
    ).toEqual([{ userId: 'u1', displayName: 'first' }]);

    const flood = Array.from({ length: MAX_PERSON_LIST + 50 }, (_, i) => ({ userId: `u${i}`, displayName: '' }));
    expect(sanitizePersonList(flood)).toHaveLength(MAX_PERSON_LIST);
  });
});

describe('sanitizeContentHash', () => {
  const validHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  it('accepts a lowercase 64-char hex digest', () => {
    expect(sanitizeContentHash(validHash)).toBe(validHash);
  });

  it('rejects wrong length, uppercase, and non-hex characters', () => {
    expect(sanitizeContentHash(validHash.slice(0, 63))).toBeNull();
    expect(sanitizeContentHash(`${validHash}a`)).toBeNull();
    expect(sanitizeContentHash(validHash.toUpperCase())).toBeNull();
    expect(sanitizeContentHash(`${validHash.slice(0, 63)}g`)).toBeNull();
  });

  it('rejects path-traversal-shaped and non-string input', () => {
    expect(sanitizeContentHash('../../etc/passwd')).toBeNull();
    expect(sanitizeContentHash(null)).toBeNull();
    expect(sanitizeContentHash(42)).toBeNull();
    expect(sanitizeContentHash({})).toBeNull();
  });
});

describe('sanitizeContentHashes', () => {
  const hash1 = '1'.repeat(64);
  const hash2 = '2'.repeat(64);

  it('returns [] for non-arrays', () => {
    expect(sanitizeContentHashes(undefined)).toEqual([]);
    expect(sanitizeContentHashes('x')).toEqual([]);
  });

  it('drops malformed hashes and keeps the rest', () => {
    expect(sanitizeContentHashes([hash1, 'not-a-hash', null, hash2])).toEqual([hash1, hash2]);
  });

  it('de-duplicates and caps the list length', () => {
    expect(sanitizeContentHashes([hash1, hash1])).toEqual([hash1]);

    const many = Array.from({ length: MAX_SOUNDBOARD_FETCH_HASHES + 10 }, (_, i) => i.toString().padStart(64, '0'));
    expect(sanitizeContentHashes(many)).toHaveLength(MAX_SOUNDBOARD_FETCH_HASHES);
  });

  it('honours a caller-supplied cap', () => {
    const many = Array.from({ length: 40 }, (_, i) => i.toString().padStart(64, '0'));
    expect(sanitizeContentHashes(many, MAX_CHAT_IMAGE_FETCH_HASHES)).toHaveLength(MAX_CHAT_IMAGE_FETCH_HASHES);
  });
});

describe('sanitizeSealedBox', () => {
  it('accepts standard base64 inside the length band, bounds included', () => {
    expect(sanitizeSealedBox('A'.repeat(40))).toBe('A'.repeat(40));
    expect(sanitizeSealedBox(`${'a+/'.repeat(10)}AAAAAAAAAA==`)).not.toBeNull();
    expect(sanitizeSealedBox('A'.repeat(wireCap(SEALED_MAX_LEN)))).not.toBeNull();
    expect(sanitizeSealedBox('A'.repeat(wireCap(SEALED_MAX_LEN) + 1))).toBeNull();
    expect(sanitizeSealedBox('A'.repeat(39))).toBeNull();
  });

  it('refuses anything else, base64url included', () => {
    for (const bad of [undefined, null, 42, {}, 'A'.repeat(39) + '-', 'A'.repeat(39) + ' ', 'A'.repeat(39) + String.fromCharCode(10), '='.repeat(40)]) {
      expect(sanitizeSealedBox(bad)).toBeNull();
    }
  });
});

describe('isSpaceKey', () => {
  it('is 43 base64url characters', () => {
    expect(isSpaceKey('A-_'.repeat(14) + 'A')).toBe(true);
    expect(isSpaceKey('A'.repeat(42))).toBe(false);
    expect(isSpaceKey('A'.repeat(44))).toBe(false);
    expect(isSpaceKey('A'.repeat(42) + '+')).toBe(false);
    expect(isSpaceKey('A'.repeat(42) + '=')).toBe(false);
    expect(isSpaceKey(undefined)).toBe(false);
  });
});

describe('sanitizeCaps', () => {
  it('keeps distinct short lowercase tokens in order, dropping anything else', () => {
    expect(sanitizeCaps(['rehome', 'Rehome', 'rehome', 'a b', '', 'x'.repeat(25), 7, 'v2-relay'])).toEqual(['rehome', 'v2-relay']);
  });

  it('keeps at most MAX_CAPS, and reads anything but a list as none', () => {
    expect(sanitizeCaps(Array.from({ length: MAX_CAPS + 4 }, (_, i) => `cap-${i}`))).toHaveLength(MAX_CAPS);
    expect(sanitizeCaps('rehome')).toEqual([]);
    expect(sanitizeCaps(undefined)).toEqual([]);
  });
});
