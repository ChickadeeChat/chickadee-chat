import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_NAME_LEN,
  MAX_FILE_SIZE_BYTES,
  sanitizeFileOfferMeta,
  MAX_BATCH_FILES,
  sanitizeFileOfferFiles,
  sanitizeFileOffer,
  suffixedFileName,
  sanitizeSaveFileName,
} from './fileSanitize';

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
