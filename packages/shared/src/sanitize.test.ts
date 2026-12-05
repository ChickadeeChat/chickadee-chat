import { describe, expect, it } from 'vitest';
import {
  CHAT_MAX_LEN,
  MAX_AVATAR_DATA_URL_LEN,
  MAX_PERSON_LIST,
  MAX_SPACE_FALLBACKS,
  MAX_CAPS,
  sanitizeCaps,
  MAX_BANNER_DATA_URL_LEN,
  MAX_BATCH_FILES,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILE_NAME_LEN,
  MAX_FILE_SIZE_BYTES,
  MAX_CHAT_ID_LEN,
  MAX_ID_LEN,
  MAX_LINK_URL_LEN,
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
  MAX_SOUNDBOARD_DURATION_MS,
  MAX_SOUNDBOARD_FETCH_HASHES,
  MAX_CUSTOM_STATUS_LEN,
  MAX_CUSTOM_STATUS_UNITS,
  MAX_PLAYING_GAMES,
  MAX_PLAYING_LEN,
  MAX_PLAYING_UNITS,
  clampGameName,
  exeName,
  sanitizePlaying,
  sanitizePlayingGames,
  MAX_SPACE_NOTE_LEN,
  sanitizeSpaceNote,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGE_DIM,
  MAX_CHAT_IMAGE_FETCH_HASHES,
  SEALED_MAX_LEN,
  wireCap,
  clampName,
  clampString,
  isSpaceKey,
  sanitizeSealedBox,
  sanitizeWhisperKey,
  sanitizeWhisperKeys,
  MAX_WHISPER_RECIPIENTS,
  sanitizeCustomStatus,
  sanitizeAccentColor,
  sanitizeUiAccentColor,
  sanitizeAvatarDataUrl,
  sanitizePersonList,
  sanitizePronunciations,
  PRONUNCIATIONS_MAX,
  PRONUNCIATION_GROUP_NAME_MAX,
  PRONUNCIATION_GROUPS_MAX,
  sanitizeRoomFeatures,
  withRoomFeature,
  sanitizeRoomList,
  MAX_ROOMS,
  sanitizeSignalingEndpoints,
  sanitizeBannerDataUrl,
  sanitizeChatId,
  sanitizeChatBody,
  MAX_CHAT_REV,
  sanitizeChatImage,
  sanitizeCustomSfxSlot,
  sanitizeExternalUrl,
  sanitizeFileOffer,
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  sanitizeSaveFileName,
  sanitizeSoundboardClipMeta,
  sanitizeSoundboardClips,
  sanitizeSoundboardIcon,
  sanitizeContentHashes,
  sanitizeContentHash,
  sanitizeSoundboardTriggerSource,
  sanitizeStatus,
  sanitizeStatusBody,
  suffixedFileName,
  SEALED_ROOM_MAX_LEN,
} from './sanitize';
import { MAX_SIGNALING_URL_LEN } from './signalingEndpoints';
import { clampGraphemes, graphemes } from './text';
import { MAX_SOUNDBOARD_ICON_NAME_LEN } from './soundboardIcons';

const tinyPng = `data:image/png;base64,${'A'.repeat(64)}`;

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

const RLO = String.fromCharCode(0x202e);
const ZWJ = String.fromCharCode(0x200d);
const FAMILY = ['\u{1F468}', '\u{1F469}', '\u{1F467}'].join(ZWJ);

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

describe('sanitizeStatus', () => {
  it('passes valid statuses through and defaults everything else to online', () => {
    expect(sanitizeStatus('away')).toBe('away');
    expect(sanitizeStatus('dnd')).toBe('dnd');
    expect(sanitizeStatus('invisible')).toBe('online');
    expect(sanitizeStatus('online')).toBe('online');
    expect(sanitizeStatus('busy')).toBe('online');
    expect(sanitizeStatus(undefined)).toBe('online');
  });
});

describe('sanitizeCustomStatus', () => {
  // Built from code points rather than pasted literals so each case documents
  // exactly which sequence it is exercising.
  const GAMEPAD = String.fromCodePoint(0x1f3ae);
  const GRIN = String.fromCodePoint(0x1f600);
  const FAMILY = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
  const FLAG_NL = String.fromCodePoint(0x1f1f3, 0x1f1f1);
  const THUMBS_TONED = String.fromCodePoint(0x1f44d, 0x1f3fd);

  it('accepts an emoji-only status', () => {
    expect(sanitizeCustomStatus({ emoji: GAMEPAD, text: '' })).toEqual({ emoji: GAMEPAD, text: '' });
  });

  it('accepts a text-only status', () => {
    expect(sanitizeCustomStatus({ emoji: '', text: 'brb' })).toEqual({ emoji: '', text: 'brb' });
  });

  it('accepts both halves together', () => {
    expect(sanitizeCustomStatus({ emoji: GAMEPAD, text: 'ranked' })).toEqual({
      emoji: GAMEPAD,
      text: 'ranked',
    });
  });

  it('returns null when nothing survives: the "cleared" state', () => {
    expect(sanitizeCustomStatus({ emoji: '', text: '' })).toBeNull();
    expect(sanitizeCustomStatus({ emoji: '', text: '   ' })).toBeNull();
    expect(sanitizeCustomStatus(null)).toBeNull();
    expect(sanitizeCustomStatus('brb')).toBeNull();
    expect(sanitizeCustomStatus(undefined)).toBeNull();
  });

  it('treats compound emoji as ONE grapheme', () => {
    for (const emoji of [FAMILY, FLAG_NL, THUMBS_TONED]) {
      expect(sanitizeCustomStatus({ emoji, text: '' })).toEqual({ emoji, text: '' });
    }
  });

  it('strips a multi-grapheme or non-emoji "emoji" without dropping the text', () => {
    expect(sanitizeCustomStatus({ emoji: GAMEPAD + GRIN, text: 'ranked' })).toEqual({
      emoji: '',
      text: 'ranked',
    });
    expect(sanitizeCustomStatus({ emoji: 'x', text: 'ranked' })).toEqual({ emoji: '', text: 'ranked' });
    expect(sanitizeCustomStatus({ emoji: 42, text: 'ranked' })).toEqual({ emoji: '', text: 'ranked' });
  });

  it('refuses a huge emoji string without segmenting it', () => {
    expect(sanitizeCustomStatus({ emoji: GAMEPAD.repeat(50_000), text: 'ok' })).toEqual({
      emoji: '',
      text: 'ok',
    });
  });

  it('clamps over-long text by GRAPHEME, not by code unit', () => {
    // Each gamepad is 2 UTF-16 code units, so a code-unit slice would keep half
    // as many glyphs and could split the final surrogate pair.
    const long = GAMEPAD.repeat(MAX_CUSTOM_STATUS_LEN + 10);
    const result = sanitizeCustomStatus({ emoji: '', text: long });
    expect(result).not.toBeNull();
    expect(graphemes(result!.text)).toHaveLength(MAX_CUSTOM_STATUS_LEN);
    expect(result!.text.endsWith(GAMEPAD)).toBe(true);
  });

  it('flattens control characters but preserves ZWJ inside text emoji', () => {
    expect(sanitizeCustomStatus({ emoji: '', text: 'line1\nline2\ttabbed' })).toEqual({
      emoji: '',
      text: 'line1 line2 tabbed',
    });
    const withFamily = sanitizeCustomStatus({ emoji: '', text: `hi ${FAMILY}` });
    expect(withFamily!.text).toBe(`hi ${FAMILY}`);
    expect(graphemes(withFamily!.text)).toHaveLength(4);
  });

  it('cuts text past MAX_CUSTOM_STATUS_UNITS at a grapheme boundary', () => {
    // One grapheme can be any length: here each is a base letter and 30 combining marks.
    const heavy = 'a' + '\u0301'.repeat(30);
    const result = sanitizeCustomStatus({ emoji: '', text: heavy.repeat(40) });
    expect(result!.text).toBe(heavy.repeat(Math.floor(MAX_CUSTOM_STATUS_UNITS / heavy.length)));
  });
});

describe('sanitizeStatusBody', () => {
  it('defaults each part by its own rule', () => {
    expect(sanitizeStatusBody({ status: 'dnd', customStatus: { emoji: '', text: 'brb' }, playing: { name: 'Hades', leads: true } })).toEqual({
      status: 'dnd',
      customStatus: { emoji: '', text: 'brb' },
      playing: { name: 'Hades', leads: true },
    });
    expect(sanitizeStatusBody({ status: 'busy', customStatus: 'brb', playing: 'Hades' })).toEqual({ status: 'online', customStatus: null, playing: null });
    expect(sanitizeStatusBody(null)).toEqual({ status: 'online', customStatus: null, playing: null });
  });
});

describe('sanitizeSpaceNote', () => {
  it('keeps line breaks, and drops other controls, bidi overrides, trailing spaces and blank runs', () => {
    expect(sanitizeSpaceNote(' Port 7777\r\n\r\n\r\n\tPass: \u202Eabc\u0007 \n')).toBe('Port 7777\n\n Pass: abc');
  });

  it('cuts whole graphemes past MAX_SPACE_NOTE_LEN units, and is null when nothing is left', () => {
    expect(sanitizeSpaceNote('a'.repeat(MAX_SPACE_NOTE_LEN + 10))).toHaveLength(MAX_SPACE_NOTE_LEN);
    expect(sanitizeSpaceNote('a'.repeat(MAX_SPACE_NOTE_LEN - 1) + '\u{1F1F3}\u{1F1F1}')).toBe('a'.repeat(MAX_SPACE_NOTE_LEN - 1));
    expect(sanitizeSpaceNote(' \n\t ')).toBeNull();
    expect(sanitizeSpaceNote(42)).toBeNull();
  });
});

describe('sanitizePlaying', () => {
  it('keeps a named game and reads leads as true only when it is', () => {
    expect(sanitizePlaying({ name: '  Hades\n II ', leads: 1 })).toEqual({ name: 'Hades II', leads: false });
    expect(sanitizePlaying({ name: ' ', leads: true })).toBeNull();
    expect(sanitizePlaying('Hades')).toBeNull();
  });

  it('clamps a name to its graphemes and code units', () => {
    expect(clampGameName('a'.repeat(MAX_PLAYING_LEN + 5))).toBe('a'.repeat(MAX_PLAYING_LEN));
    const flags = '🇳🇱'.repeat(MAX_PLAYING_LEN);
    expect(clampGameName(flags).length).toBeLessThanOrEqual(MAX_PLAYING_UNITS);
  });
});

describe('sanitizePlayingGames', () => {
  it('keeps one named entry per exe, matched without case or folder', () => {
    expect(exeName('C:\\Games\\Hades\\Hades.EXE')).toBe('hades.exe');
    expect(
      sanitizePlayingGames([
        { path: 'C:\\Games\\Hades.exe', name: 'Hades' },
        { path: 'D:\\Copy\\HADES.exe', name: 'Again' },
        { path: 'C:\\a.exe', name: ' ' },
        { path: '', name: 'No path' },
        null,
      ]),
    ).toEqual([{ path: 'C:\\Games\\Hades.exe', name: 'Hades' }]);
  });

  it('stops at MAX_PLAYING_GAMES', () => {
    const many = Array.from({ length: MAX_PLAYING_GAMES + 3 }, (_, i) => ({ path: `C:\\g${i}.exe`, name: `G${i}` }));
    expect(sanitizePlayingGames(many)).toHaveLength(MAX_PLAYING_GAMES);
  });
});

describe('sanitizeFileOfferMeta', () => {
  it('passes a normal name + size through', () => {
    expect(sanitizeFileOfferMeta('video.mp4', 2_147_483_648)).toEqual({
      name: 'video.mp4',
      size: 2_147_483_648,
    });
  });

  it('clamps over-long names to MAX_FILE_NAME_LEN', () => {
    const meta = sanitizeFileOfferMeta('a'.repeat(300), 10);
    expect(meta?.name).toHaveLength(MAX_FILE_NAME_LEN);
  });

  it('allows size 0 (empty files are valid transfers)', () => {
    expect(sanitizeFileOfferMeta('empty.txt', 0)).toEqual({ name: 'empty.txt', size: 0 });
  });

  it('rejects empty / non-string names', () => {
    expect(sanitizeFileOfferMeta('', 10)).toBeNull();
    expect(sanitizeFileOfferMeta('   ', 10)).toBeNull();
    expect(sanitizeFileOfferMeta(null, 10)).toBeNull();
    expect(sanitizeFileOfferMeta(42, 10)).toBeNull();
  });

  it('rejects invalid sizes', () => {
    expect(sanitizeFileOfferMeta('a.txt', -1)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', 1.5)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', Number.NaN)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', Number.POSITIVE_INFINITY)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', MAX_FILE_SIZE_BYTES + 1)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', '10' as unknown as number)).toBeNull();
    expect(sanitizeFileOfferMeta('a.txt', undefined)).toBeNull();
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

describe('sanitizePronunciations', () => {
  it('keeps good entries, trimming the respelling', () => {
    expect(sanitizePronunciations([{ word: "Xy_rex's9", sayAs: "  zy rex-o's " }])).toEqual([{ word: "Xy_rex's9", sayAs: "zy rex-o's" }]);
  });

  it('returns [] for non-arrays and drops bad shapes', () => {
    expect(sanitizePronunciations(undefined)).toEqual([]);
    expect(sanitizePronunciations({ word: 'a', sayAs: 'b' })).toEqual([]);
    expect(sanitizePronunciations([null, 7, 'x', {}, { word: 'a' }, { word: 1, sayAs: 'b' }, { word: 'a', sayAs: 2 }])).toEqual([]);
  });

  it('enforces the word charset and both length limits', () => {
    expect(sanitizePronunciations([{ word: 'a b', sayAs: 'x' }, { word: 'a-b', sayAs: 'x' }, { word: '', sayAs: 'x' }, { word: 'é', sayAs: 'x' }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a'.repeat(41), sayAs: 'x' }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a'.repeat(40), sayAs: 'x' }])).toHaveLength(1);
    expect(sanitizePronunciations([{ word: 'a', sayAs: 'x'.repeat(81) }])).toEqual([]);
    expect(sanitizePronunciations([{ word: 'a', sayAs: 'x'.repeat(80) }])).toHaveLength(1);
  });

  it('refuses an empty or non-letter respelling', () => {
    expect(sanitizePronunciations([{ word: 'a', sayAs: '   ' }, { word: 'b', sayAs: 'x1' }, { word: 'c', sayAs: 'x.y' }])).toEqual([]);
  });

  it('de-duplicates by lowercased word (first wins) and caps the list', () => {
    expect(sanitizePronunciations([{ word: 'Ada', sayAs: 'ay da' }, { word: 'ADA', sayAs: 'ah da' }])).toEqual([{ word: 'Ada', sayAs: 'ay da' }]);
    const flood = Array.from({ length: PRONUNCIATIONS_MAX + 20 }, (_, i) => ({ word: `w${i}`, sayAs: 'x' }));
    expect(sanitizePronunciations(flood)).toHaveLength(PRONUNCIATIONS_MAX);
  });

  it('passes an old flat list through unchanged', () => {
    const flat = [{ word: 'a', sayAs: 'x' }, { word: 'b', sayAs: 'y' }];
    expect(sanitizePronunciations(flat)).toEqual(flat);
  });

  it('keeps headings trimmed and clamped, dropping empty and case-duplicate ones', () => {
    const long = 'g'.repeat(PRONUNCIATION_GROUP_NAME_MAX + 5);
    expect(sanitizePronunciations([{ group: '  Names ' }, { group: '   ' }, { group: 'NAMES' }, { group: 7 }, { group: long }, { word: 'a', sayAs: 'x' }])).toEqual([
      { group: 'Names' },
      { group: 'g'.repeat(PRONUNCIATION_GROUP_NAME_MAX) },
      { word: 'a', sayAs: 'x' },
    ]);
  });

  it('keeps collapsed only when it is true', () => {
    expect(sanitizePronunciations([{ group: 'A', collapsed: true }, { group: 'B', collapsed: 'yes' }, { group: 'C', collapsed: false }, { group: 'D', collapsed: 1 }])).toEqual([
      { group: 'A', collapsed: true },
      { group: 'B' },
      { group: 'C' },
      { group: 'D' },
    ]);
  });

  it('caps headings and counts only words toward the word cap', () => {
    const groups = Array.from({ length: PRONUNCIATION_GROUPS_MAX + 5 }, (_, i) => ({ group: `g${i}` }));
    expect(sanitizePronunciations(groups)).toHaveLength(PRONUNCIATION_GROUPS_MAX);
    const mixed = [
      ...Array.from({ length: PRONUNCIATIONS_MAX }, (_, i) => ({ word: `w${i}`, sayAs: 'x' })),
      { group: 'late' },
      { word: 'extra', sayAs: 'x' },
    ];
    const out = sanitizePronunciations(mixed);
    expect(out).toHaveLength(PRONUNCIATIONS_MAX + 1);
    expect(out[PRONUNCIATIONS_MAX]).toEqual({ group: 'late' });
  });
});

describe('withRoomFeature', () => {
  it('switches one feature off in canonical order, and back on, with nothing off as undefined', () => {
    expect(withRoomFeature(['reactions'], 'soundboard', false)).toEqual(['soundboard', 'reactions']);
    expect(withRoomFeature(['soundboard', 'reactions'], 'soundboard', false)).toEqual(['soundboard', 'reactions']);
    expect(withRoomFeature(['chat', 'reactions'], 'chat', true)).toEqual(['reactions']);
    expect(withRoomFeature(['chat'], 'chat', true)).toBeUndefined();
    expect(withRoomFeature(undefined, 'reactions', true)).toBeUndefined();
  });
});

describe('sanitizeRoomFeatures', () => {
  it('keeps known features in one canonical order, once each', () => {
    expect(sanitizeRoomFeatures(['reactions', 'soundboard', 'reactions'])).toEqual(['soundboard', 'reactions']);
  });

  it('drops anything else, and reads a non-array as nothing switched off', () => {
    expect(sanitizeRoomFeatures(['chat', 'camera', 7, null])).toEqual(['chat']);
    expect(sanitizeRoomFeatures('chat')).toEqual([]);
    expect(sanitizeRoomFeatures(undefined)).toEqual([]);
  });
});

describe('sanitizeFileOfferFiles', () => {
  const file = (name: string, size: number): { name: string; size: number } => ({ name, size });

  it('passes a valid batch through with names clamped', () => {
    const files = sanitizeFileOfferFiles([file('a.mp4', 100), file('b'.repeat(300), 200)]);
    expect(files).toHaveLength(2);
    expect(files?.[0]).toEqual({ name: 'a.mp4', size: 100 });
    expect(files?.[1].name).toHaveLength(MAX_FILE_NAME_LEN);
  });

  it('rejects non-batches: single entry, empty, over the cap, non-arrays', () => {
    expect(sanitizeFileOfferFiles([file('a.mp4', 1)])).toBeNull();
    expect(sanitizeFileOfferFiles([])).toBeNull();
    const tooMany = Array.from({ length: MAX_BATCH_FILES + 1 }, (_, i) => file(`f${i}`, 1));
    expect(sanitizeFileOfferFiles(tooMany)).toBeNull();
    expect(sanitizeFileOfferFiles(Array.from({ length: MAX_BATCH_FILES }, (_, i) => file(`f${i}`, 1)))).toHaveLength(MAX_BATCH_FILES);
    expect(sanitizeFileOfferFiles('nope')).toBeNull();
    expect(sanitizeFileOfferFiles(undefined)).toBeNull();
  });

  it('rejects the whole batch on any bad entry', () => {
    expect(sanitizeFileOfferFiles([file('a.mp4', 1), file('', 1)])).toBeNull();
    expect(sanitizeFileOfferFiles([file('a.mp4', 1), file('b.mp4', -1)])).toBeNull();
    expect(sanitizeFileOfferFiles([file('a.mp4', 1), null])).toBeNull();
    expect(sanitizeFileOfferFiles([file('a.mp4', 1), 'x'])).toBeNull();
  });

  it('allows zero-byte entries', () => {
    expect(sanitizeFileOfferFiles([file('a', 0), file('b', 0)])).toHaveLength(2);
  });
});

describe('sanitizeFileOffer', () => {
  it('accepts a batch whose files are each in bounds even when its total passes MAX_FILE_SIZE_BYTES', () => {
    const size = 40 * 1024 ** 3;
    const files = [{ name: 'a.bin', size }, { name: 'b.bin', size }];
    expect(sanitizeFileOffer({ name: 'a.bin', size: 2 * size, files })).toEqual({ name: 'a.bin', size: 2 * size, files });
  });

  it('rejects a files array outside 2..MAX_BATCH_FILES', () => {
    const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, size: 1 }));
    expect(sanitizeFileOffer({ name: 'a', size: 1, files: batch(1) })).toBeNull();
    expect(sanitizeFileOffer({ name: 'a', size: 1, files: batch(MAX_BATCH_FILES + 1) })).toBeNull();
    expect(sanitizeFileOffer({ name: 'a', size: 2, files: batch(2) })).not.toBeNull();
  });

  it('rejects the whole offer on one bad entry', () => {
    expect(sanitizeFileOffer({ name: 'a', size: 3, files: [{ name: 'a', size: 1 }, { name: '', size: 2 }] })).toBeNull();
  });

  it('bounds a batch size by files.length * MAX_FILE_SIZE_BYTES', () => {
    const files = [{ name: 'a', size: 1 }, { name: 'b', size: 1 }];
    expect(sanitizeFileOffer({ name: 'a', size: 2 * MAX_FILE_SIZE_BYTES, files })).not.toBeNull();
    expect(sanitizeFileOffer({ name: 'a', size: 2 * MAX_FILE_SIZE_BYTES + 1, files })).toBeNull();
  });

  it('rejects a single file with a bad name or size', () => {
    expect(sanitizeFileOffer({ name: 'a.mp4', size: -1 })).toBeNull();
    expect(sanitizeFileOffer({ name: '', size: 1 })).toBeNull();
  });
});

describe('suffixedFileName', () => {
  it('inserts the suffix before the last extension', () => {
    expect(suffixedFileName('clip.mp4', 2)).toBe('clip (2).mp4');
    expect(suffixedFileName('archive.tar.gz', 3)).toBe('archive.tar (3).gz');
  });

  it('appends for extension-less and leading-dot names', () => {
    expect(suffixedFileName('README', 2)).toBe('README (2)');
    expect(suffixedFileName('.env', 2)).toBe('.env (2)');
  });
});

describe('sanitizeSaveFileName', () => {
  it('passes ordinary filenames through untouched', () => {
    expect(sanitizeSaveFileName('My Vacation video.mp4')).toBe('My Vacation video.mp4');
    expect(sanitizeSaveFileName('report-v2_final (1).pdf')).toBe('report-v2_final (1).pdf');
  });

  it('replaces path separators and reserved punctuation', () => {
    expect(sanitizeSaveFileName('..\\..\\evil.exe')).toBe('_.._evil.exe');
    expect(sanitizeSaveFileName('a/b/c.txt')).toBe('a_b_c.txt');
    expect(sanitizeSaveFileName('a?:*.mp4')).toBe('a___.mp4');
    expect(sanitizeSaveFileName('quote"less<file>.txt')).toBe('quote_less_file_.txt');
  });

  it('strips control characters', () => {
    const bell = String.fromCharCode(7);
    expect(sanitizeSaveFileName(`a${bell}b.txt`)).toBe('a_b.txt');
  });

  it('strips invisible bidi controls, DEL and C1 controls', () => {
    const rlo = String.fromCharCode(0x202e);
    expect(sanitizeSaveFileName(`invoice${rlo}gpj.exe`)).toBe('invoice_gpj.exe');
    for (const code of [0x7f, 0x85, 0x9f, 0x200e, 0x200f, 0x202a, 0x2066, 0x2069]) {
      expect(sanitizeSaveFileName(`a${String.fromCharCode(code)}b.txt`)).toBe('a_b.txt');
    }
    expect(sanitizeSaveFileName('naïve café 日本.txt')).toBe('naïve café 日本.txt');
  });

  it('is idempotent, since a prompt shows the name main sanitizes again', () => {
    for (const raw of ['con.txt', 'a/b?.txt', ' .hidden. ', '', 'COM1', 'con .txt', `x${String.fromCharCode(0x202e)}y`]) {
      const once = sanitizeSaveFileName(raw);
      expect(sanitizeSaveFileName(once)).toBe(once);
    }
  });

  it('trims leading/trailing dots and spaces', () => {
    expect(sanitizeSaveFileName('...hidden.txt')).toBe('hidden.txt');
    expect(sanitizeSaveFileName('name.txt. . ')).toBe('name.txt');
  });

  it('escapes Windows reserved device names', () => {
    expect(sanitizeSaveFileName('con.txt')).toBe('_con.txt');
    expect(sanitizeSaveFileName('COM1')).toBe('_COM1');
    expect(sanitizeSaveFileName('nul')).toBe('_nul');
    expect(sanitizeSaveFileName('console.txt')).toBe('console.txt');
  });

  it('escapes the console names, the zero ports and the superscript ports', () => {
    const [one, three] = [String.fromCharCode(0xb9), String.fromCharCode(0xb3)];
    expect(sanitizeSaveFileName('CONIN$')).toBe('_CONIN$');
    expect(sanitizeSaveFileName('conout$.log')).toBe('_conout$.log');
    expect(sanitizeSaveFileName('COM0')).toBe('_COM0');
    expect(sanitizeSaveFileName('lpt0.txt')).toBe('_lpt0.txt');
    expect(sanitizeSaveFileName(`COM${one}`)).toBe(`_COM${one}`);
    expect(sanitizeSaveFileName(`lpt${three}.txt`)).toBe(`_lpt${three}.txt`);
    expect(sanitizeSaveFileName('con .txt')).toBe('_con .txt');
  });

  it('leaves names that only look like devices', () => {
    for (const name of ['COM10', `COM${String.fromCharCode(0x2074)}`, 'conin', 'CONIN$x.txt', 'lpt.txt']) {
      expect(sanitizeSaveFileName(name)).toBe(name);
    }
  });

  it('falls back to "download" when nothing survives', () => {
    expect(sanitizeSaveFileName('')).toBe('download');
    expect(sanitizeSaveFileName('. . .')).toBe('download');
    expect(sanitizeSaveFileName(null)).toBe('download');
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

describe('sanitizeSoundboardIcon', () => {
  it('accepts an allowlisted name', () => {
    expect(sanitizeSoundboardIcon('bell')).toBe('bell');
    expect(sanitizeSoundboardIcon('waves-horizontal')).toBe('waves-horizontal');
  });

  it('returns undefined for anything off the allowlist', () => {
    expect(sanitizeSoundboardIcon('not-a-real-icon')).toBeUndefined();
    expect(sanitizeSoundboardIcon('Bell')).toBeUndefined(); // canonical ids are lowercase kebab
    expect(sanitizeSoundboardIcon('')).toBeUndefined();
  });

  it('rejects inherited Object properties', () => {
    // The Set has no prototype chain, unlike the renderer's icon map: this is
    // the same class of hole resolveSoundboardIcon guards against.
    expect(sanitizeSoundboardIcon('constructor')).toBeUndefined();
    expect(sanitizeSoundboardIcon('toString')).toBeUndefined();
    expect(sanitizeSoundboardIcon('__proto__')).toBeUndefined();
  });

  it('rejects non-strings and an over-long string', () => {
    for (const bad of [null, undefined, 42, {}, ['bell']]) {
      expect(sanitizeSoundboardIcon(bad)).toBeUndefined();
    }
    // Length is checked BEFORE the set lookup so a huge string is never hashed.
    expect(sanitizeSoundboardIcon('a'.repeat(MAX_SOUNDBOARD_ICON_NAME_LEN + 1))).toBeUndefined();
  });
});

describe('sanitizeSoundboardClipMeta', () => {
  const hash = 'a'.repeat(64);

  it('passes a well-formed entry through', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'Air Horn', durationMs: 2500, sizeBytes: 40_000, group: 'Party' }),
    ).toEqual({
      hash,
      name: 'Air Horn',
      durationMs: 2500,
      sizeBytes: 40_000,
      group: 'Party',
    });
  });

  it('rejects an invalid hash', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash: 'not-a-hash', name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' }),
    ).toBeNull();
  });

  it('rejects an empty name', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: '', durationMs: 100, sizeBytes: 100, group: 'c' })).toBeNull();
  });

  it('rejects an empty group', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: '' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100 }),
    ).toBeNull();
  });

  it('clamps an over-long group rather than rejecting', () => {
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c'.repeat(500),
    });
    expect(entry!.group).toHaveLength(MAX_SOUNDBOARD_GROUP_NAME_LEN);
  });

  it('carries an allowlisted icon through', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c', icon: 'bell' }),
    ).toMatchObject({ icon: 'bell' });
  });

  it('STRIPS an unrecognized icon rather than dropping the clip', () => {
    // A newer peer picking an icon this build doesn't know must still get its
    // clip rendered: losing the whole entry over a cosmetic field would be absurd.
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c',
      icon: 'not-a-real-icon',
    });
    expect(entry).not.toBeNull();
    expect(entry).not.toHaveProperty('icon');
  });

  it('leaves the icon key ABSENT (never null or empty) when there is none', () => {
    // Absent, the shape deriveSharedClipMeta advertises, so the two can't drift
    // apart on the wire.
    const entry = sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' });
    expect(entry).not.toHaveProperty('icon');
    for (const bad of [null, '', 42, {}, ['bell']]) {
      const stripped = sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: 100,
        group: 'c',
        icon: bad,
      });
      expect(stripped).not.toBeNull();
      expect(stripped).not.toHaveProperty('icon');
    }
  });

  it('carries a valid colour through, normalized to lowercase', () => {
    // Unlike icon, colour has a canonical form: two clients writing #8B5CF6 and
    // #8b5cf6 must produce the same advertised bytes.
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c', color: '#8B5CF6' }),
    ).toMatchObject({ color: '#8b5cf6' });
  });

  it('STRIPS a malformed colour rather than dropping the clip', () => {
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c',
      color: 'red; drop table',
    });
    expect(entry).toMatchObject({ name: 'x' });
    expect(entry).not.toHaveProperty('color');
  });

  it('leaves the colour key ABSENT (never null or empty) when there is none', () => {
    // Absent must be byte-identical to what a pre-colour client sends.
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' }),
    ).not.toHaveProperty('color');
    for (const bad of [null, '', 42, {}, ['#ffffff'], '#fff', 'rgb(0,0,0)']) {
      const stripped = sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: 100,
        group: 'c',
        color: bad,
      });
      expect(stripped).not.toBeNull();
      expect(stripped).not.toHaveProperty('color');
    }
  });

  it('rejects a negative, non-finite, or over-cap duration', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: -1, sizeBytes: 100, group: 'c' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: Infinity, sizeBytes: 100, group: 'c' }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: MAX_SOUNDBOARD_DURATION_MS + 1,
        sizeBytes: 100,
        group: 'c',
      }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: MAX_SOUNDBOARD_DURATION_MS,
        sizeBytes: 100,
        group: 'c',
      }),
    ).not.toBeNull();
  });

  it('rejects a negative, non-integer, or over-cap size', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: -1, group: 'c' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 1.5, group: 'c' }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: MAX_SOUNDBOARD_CLIP_SIZE_BYTES + 1,
        group: 'c',
      }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
        group: 'c',
      }),
    ).not.toBeNull();
  });

  it('clamps an over-long name rather than rejecting', () => {
    const entry = sanitizeSoundboardClipMeta({ hash, name: 'x'.repeat(500), durationMs: 100, sizeBytes: 100, group: 'c' });
    expect(entry!.name).toHaveLength(MAX_SOUNDBOARD_CLIP_NAME_LEN);
  });

  it('rejects non-objects and missing fields', () => {
    expect(sanitizeSoundboardClipMeta(null)).toBeNull();
    expect(sanitizeSoundboardClipMeta('x')).toBeNull();
    expect(sanitizeSoundboardClipMeta({ hash })).toBeNull();
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100 })).toBeNull();
  });
});

describe('sanitizeSoundboardClips', () => {
  const hash1 = '1'.repeat(64);
  const hash2 = '2'.repeat(64);

  it('returns [] for non-arrays', () => {
    expect(sanitizeSoundboardClips(undefined)).toEqual([]);
    expect(sanitizeSoundboardClips('x')).toEqual([]);
  });

  it('drops malformed entries and keeps the rest', () => {
    expect(
      sanitizeSoundboardClips([
        { hash: hash1, name: 'A', durationMs: 100, sizeBytes: 100, group: 'Party' },
        null,
        { hash: 'bad', name: 'B', durationMs: 100, sizeBytes: 100, group: 'Party' },
        { hash: hash2, name: 'C', durationMs: 200, sizeBytes: 200, group: 'Party' },
      ]),
    ).toEqual([
      { hash: hash1, name: 'A', durationMs: 100, sizeBytes: 100, group: 'Party' },
      { hash: hash2, name: 'C', durationMs: 200, sizeBytes: 200, group: 'Party' },
    ]);
  });

  it('de-duplicates by hash (first wins) and caps the list length', () => {
    const deduped = sanitizeSoundboardClips([
      { hash: hash1, name: 'First', durationMs: 100, sizeBytes: 100, group: 'Party' },
      { hash: hash1, name: 'Second', durationMs: 200, sizeBytes: 200, group: 'Party' },
    ]);
    expect(deduped).toEqual([{ hash: hash1, name: 'First', durationMs: 100, sizeBytes: 100, group: 'Party' }]);

    const many = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 10 }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: 'Party',
    }));
    expect(sanitizeSoundboardClips(many)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('accepts exactly the cap however many groups the clips are spread over', () => {
    // The positive proof the group axis is gone: 5 distinct groups at the
    // clip boundary, where the old two-group rule would have kept only 2.
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: `C${i % 5}`,
    }));
    expect(sanitizeSoundboardClips(clips)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('truncates at the count cap regardless of group', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 1 }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: i < 6 ? 'A' : 'B',
    }));
    expect(sanitizeSoundboardClips(clips)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('keeps every distinct group: the count cap is the only axis', () => {
    const result = sanitizeSoundboardClips([
      { hash: hash1, name: 'A1', durationMs: 100, sizeBytes: 100, group: 'A' },
      { hash: hash2, name: 'B1', durationMs: 100, sizeBytes: 100, group: 'B' },
      { hash: '3'.repeat(64), name: 'C1', durationMs: 100, sizeBytes: 100, group: 'C' },
      { hash: '4'.repeat(64), name: 'A2', durationMs: 100, sizeBytes: 100, group: 'A' },
    ]);
    expect(result.map((c) => c.name)).toEqual(['A1', 'B1', 'C1', 'A2']);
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

describe('sanitizeCustomSfxSlot', () => {
  it('accepts every known slot id', () => {
    expect(sanitizeCustomSfxSlot('join')).toBe('join');
    expect(sanitizeCustomSfxSlot('leave')).toBe('leave');
    expect(sanitizeCustomSfxSlot('spaceJoin')).toBe('spaceJoin');
    expect(sanitizeCustomSfxSlot('spaceLeave')).toBe('spaceLeave');
    expect(sanitizeCustomSfxSlot('connection')).toBe('connection');
  });

  it('rejects anything else', () => {
    // The retired slot that `join`/`leave` replaced: a stale renderer must not
    // be able to write to a path outside the current allowlist.
    expect(sanitizeCustomSfxSlot('joinLeave')).toBeNull();
    expect(sanitizeCustomSfxSlot('')).toBeNull();
    expect(sanitizeCustomSfxSlot(null)).toBeNull();
    expect(sanitizeCustomSfxSlot(undefined)).toBeNull();
    expect(sanitizeCustomSfxSlot('../../etc/passwd')).toBeNull();
  });
});

describe('sanitizeSoundboardTriggerSource', () => {
  it('accepts "preset" and "custom"', () => {
    expect(sanitizeSoundboardTriggerSource('preset')).toBe('preset');
    expect(sanitizeSoundboardTriggerSource('custom')).toBe('custom');
  });

  it('rejects anything else', () => {
    expect(sanitizeSoundboardTriggerSource('other')).toBeNull();
    expect(sanitizeSoundboardTriggerSource('')).toBeNull();
    expect(sanitizeSoundboardTriggerSource(null)).toBeNull();
    expect(sanitizeSoundboardTriggerSource(undefined)).toBeNull();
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

describe('sanitizeSignalingEndpoints', () => {
  it('normalizes and preserves order', () => {
    expect(sanitizeSignalingEndpoints(['wss://a.example.com', 'b.example.com:8080'])).toEqual([
      'wss://a.example.com',
      'ws://b.example.com:8080',
    ]);
  });

  it("rejects non-WebSocket schemes: these URLs go straight to every member's WebSocket constructor", () => {
    expect(sanitizeSignalingEndpoints(['http://evil.example.com', 'javascript:alert(1)', 'file:///etc/passwd'])).toEqual([]);
  });

  it('keeps the usable entries when only some are bad', () => {
    expect(sanitizeSignalingEndpoints(['http://bad', 'ws://good:1'])).toEqual(['ws://good:1']);
  });

  it('de-duplicates entries differing only in canonical form', () => {
    expect(sanitizeSignalingEndpoints(['ws://a:1', 'WS://A:1/'])).toEqual(['ws://a:1']);
  });

  it('caps the list', () => {
    const many = Array.from({ length: MAX_SPACE_FALLBACKS + 3 }, (_, i) => `ws://h${i}:1`);
    expect(sanitizeSignalingEndpoints(many)).toHaveLength(MAX_SPACE_FALLBACKS);
  });

  // Frozen with v1.0: every installed parser and embedded server cuts a Space's list to it.
  it('holds four hosts of three addresses each', () => {
    expect(MAX_SPACE_FALLBACKS).toBe(12);
  });

  it('drops an over-long URL before parsing it', () => {
    const huge = 'ws://' + 'a'.repeat(MAX_SIGNALING_URL_LEN) + '.example.com';
    expect(sanitizeSignalingEndpoints([huge, 'ws://ok:1'])).toEqual(['ws://ok:1']);
  });

  it('returns an empty list for non-array and non-string input', () => {
    expect(sanitizeSignalingEndpoints(undefined)).toEqual([]);
    expect(sanitizeSignalingEndpoints('ws://a:1')).toEqual([]);
    expect(sanitizeSignalingEndpoints([null, 42, {}, []])).toEqual([]);
  });
});

describe('sanitizeRoomList', () => {
  const BOX = 'QUJD'.repeat(12);

  it('passes a normal list through, its label and icon only in the box', () => {
    expect(sanitizeRoomList([{ id: 'lounge', box: BOX, label: 'Lounge', icon: 'sofa' }])).toEqual([{ id: 'lounge', box: BOX }]);
  });

  it('returns [] for non-arrays and drops malformed entries', () => {
    expect(sanitizeRoomList(undefined)).toEqual([]);
    expect(sanitizeRoomList('rooms')).toEqual([]);
    expect(sanitizeRoomList([null, 42, {}, { id: '' }, { id: 'a' }])).toEqual([]);
  });

  it('drops a room without a box or with one past the cap, clamps the id, de-dupes by id, keeps createdBy', () => {
    const [a, b] = sanitizeRoomList([
      { id: 'a', box: BOX, createdBy: 'uid-1' },
      { id: 'x'.repeat(500), box: BOX },
      { id: 'a', box: BOX },
      { id: 'c', box: 'not base64!' },
      { id: 'd', box: 'A'.repeat(wireCap(SEALED_ROOM_MAX_LEN) + 4) },
    ]);
    expect(a).toEqual({ id: 'a', box: BOX, createdBy: 'uid-1' });
    expect(b!.id).toHaveLength(128);
    expect(sanitizeRoomList([{ id: 'a', box: BOX }, { id: 'a', box: BOX }, { id: 'c', box: 'not base64!' }])).toHaveLength(1);
  });

  it("drops a room whose id holds the server's room-key separator", () => {
    expect(sanitizeRoomList([{ id: 'b', box: BOX }, { id: 'b:c', box: BOX }]).map((r) => r.id)).toEqual(['b']);
  });

  it("drops a room whose id takes the client's reserved `__` prefix", () => {
    expect(sanitizeRoomList([{ id: '__space__', box: BOX }, { id: '_a', box: BOX }]).map((r) => r.id)).toEqual(['_a']);
  });

  it('caps the list at MAX_ROOMS', () => {
    const flood = Array.from({ length: MAX_ROOMS + 10 }, (_, i) => ({ id: `r${i}`, box: BOX }));
    expect(sanitizeRoomList(flood)).toHaveLength(MAX_ROOMS);
  });

  it('keeps a valid user limit and strips a malformed one without dropping the room', () => {
    const rooms = sanitizeRoomList([
      { id: 'duo', box: BOX, userLimit: 2 },
      { id: 'big', box: BOX, userLimit: 99 },
      { id: 'odd', box: BOX, userLimit: '3' },
    ]);
    expect(rooms.map((r) => r.userLimit)).toEqual([2, undefined, undefined]);
    expect(rooms[1]).not.toHaveProperty('userLimit');
  });

  it('keeps switched-off features in canonical order, and omits the key when none remain', () => {
    const [quiet, loud] = sanitizeRoomList([
      { id: 'quiet', box: BOX, featuresOff: ['reactions', 'bogus', 'chat'] },
      { id: 'loud', box: BOX, featuresOff: ['bogus'] },
    ]);
    expect(quiet!.featuresOff).toEqual(['chat', 'reactions']);
    expect(loud).not.toHaveProperty('featuresOff');
  });
});

