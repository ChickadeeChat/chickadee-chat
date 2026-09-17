import { describe, expect, it } from 'vitest';
import {
  MAX_SHARED_FOLDER_DEPTH,
  MAX_SHARED_FOLDER_FETCH_FILES,
  sanitizeSharedFolderFiles,
  sanitizeSharedFolderPath,
  sanitizeSharedFolderRev,
} from './sharedFolder';

const ch = (code: number): string => String.fromCharCode(code);

describe('sanitizeSharedFolderPath', () => {
  it('passes ordinary relative paths through unchanged, Unicode included', () => {
    for (const path of [
      'readme.txt',
      'Mods/textures/grass.png',
      '.minecraft/config/x.json',
      'Fotos/Zürich 2026/日本.jpg',
      '🎮 Games/save (2).bin',
      ' leading space.txt',
    ]) {
      expect(sanitizeSharedFolderPath(path)).toBe(path);
    }
  });

  it('refuses traversal, absolute and empty segments rather than repairing them', () => {
    for (const path of ['../up.txt', 'a/../b.txt', './a.txt', '/abs.txt', 'a//b.txt', 'a/', '', 'C:/x.txt']) {
      expect(sanitizeSharedFolderPath(path)).toBeNull();
    }
  });

  it('refuses a backslash, Windows-reserved punctuation, and names Windows would rewrite', () => {
    for (const path of [
      `a${ch(92)}b.txt`,
      'a:b.txt',
      'what?.txt',
      'star*.txt',
      'pipe|.txt',
      'quote".txt',
      'angle<.txt',
      'dot./x.txt',
      'space /x.txt',
      'trailing.',
    ]) {
      expect(sanitizeSharedFolderPath(path)).toBeNull();
    }
  });

  it('refuses control characters and the invisible bidi controls', () => {
    for (const code of [0x00, 0x09, 0x1f, 0x7f, 0x85, 0x9f, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069]) {
      expect(sanitizeSharedFolderPath(`a${ch(code)}b.txt`)).toBeNull();
    }
  });

  it('bounds the whole path, each segment and the depth', () => {
    const longest = `${'a'.repeat(200)}/${'b'.repeat(199)}`;
    expect(sanitizeSharedFolderPath(longest)).toBe(longest);
    expect(sanitizeSharedFolderPath(`${longest}b`)).toBeNull();
    expect(sanitizeSharedFolderPath('s'.repeat(256))).toBeNull();

    const deepest = Array.from({ length: MAX_SHARED_FOLDER_DEPTH }, () => 'd').join('/');
    expect(sanitizeSharedFolderPath(deepest)).toBe(deepest);
    expect(sanitizeSharedFolderPath(`${deepest}/x`)).toBeNull();
    expect(sanitizeSharedFolderPath(42)).toBeNull();
  });
});

describe('sanitizeSharedFolderFiles', () => {
  it('keeps valid refs in their order', () => {
    const refs = [
      { path: 'b.txt', size: 2 },
      { path: 'a/empty.txt', size: 0 },
    ];
    expect(sanitizeSharedFolderFiles(refs)).toEqual(refs);
  });

  it('drops extra properties rather than relaying them', () => {
    expect(sanitizeSharedFolderFiles([{ path: 'a.txt', size: 1, evil: true }])).toEqual([{ path: 'a.txt', size: 1 }]);
  });

  it('rejects the whole list for one bad ref, an empty list, or too many refs', () => {
    const ok = { path: 'ok.txt', size: 1 };
    for (const bad of [{ path: '../x', size: 1 }, { path: 'x', size: -1 }, { path: 'x', size: 0.5 }, { path: 'x' }, 'x', null]) {
      expect(sanitizeSharedFolderFiles([ok, bad])).toBeNull();
    }
    expect(sanitizeSharedFolderFiles([])).toBeNull();
    expect(sanitizeSharedFolderFiles('nope')).toBeNull();
    expect(sanitizeSharedFolderFiles(Array.from({ length: MAX_SHARED_FOLDER_FETCH_FILES }, () => ok))).toHaveLength(
      MAX_SHARED_FOLDER_FETCH_FILES,
    );
    expect(sanitizeSharedFolderFiles(Array.from({ length: MAX_SHARED_FOLDER_FETCH_FILES + 1 }, () => ok))).toBeNull();
  });
});

describe('sanitizeSharedFolderRev', () => {
  it('accepts only a 16-digit lowercase hex digest', () => {
    expect(sanitizeSharedFolderRev('0123456789abcdef')).toBe('0123456789abcdef');
    for (const value of ['0123456789ABCDEF', '0123', '0123456789abcdef0', 'zzzzzzzzzzzzzzzz', 7, null]) {
      expect(sanitizeSharedFolderRev(value)).toBeUndefined();
    }
  });
});
