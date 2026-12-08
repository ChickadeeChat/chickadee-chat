import { describe, expect, it } from 'vitest';
import {
  sanitizeStatus,
  MAX_CUSTOM_STATUS_LEN,
  MAX_CUSTOM_STATUS_UNITS,
  MAX_PLAYING_LEN,
  MAX_PLAYING_UNITS,
  MAX_PLAYING_GAMES,
  sanitizeCustomStatus,
  clampGameName,
  sanitizePlaying,
  exeName,
  sanitizePlayingGames,
  sanitizeStatusBody,
} from './statusSanitize';
import { graphemes } from './text';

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
