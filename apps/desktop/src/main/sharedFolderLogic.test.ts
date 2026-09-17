import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_SHARED_FOLDER_FILES, sanitizeSharedFolderRev } from '@chickadee/shared';
import {
  evaluateShareRoot,
  isCloudOnly,
  isSameOrInside,
  scanShare,
  serializeCatalog,
  skipReason,
  type ScanDirent,
  type ScanIo,
  type ShareRootContext,
} from './sharedFolderLogic';

const w = path.win32;

const ctx: ShareRootContext = {
  home: 'C:\\Users\\ana',
  appData: ['C:\\Users\\ana\\AppData\\Roaming', 'C:\\Users\\ana\\AppData\\Local'],
  userData: 'C:\\Users\\ana\\AppData\\Roaming\\Chickadee',
  systemRoots: ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData'],
  broadFolders: ['C:\\Users\\ana\\Documents', 'C:\\Users\\ana\\Downloads', 'C:\\Users\\ana\\OneDrive', ''],
  downloadDir: 'C:\\Users\\ana\\Downloads',
};

const judge = (root: string, over: Partial<ShareRootContext> = {}) => evaluateShareRoot(root, { ...ctx, ...over }, w);

describe('isSameOrInside', () => {
  it('is case-insensitive on Windows and never matches a sibling that shares a prefix', () => {
    expect(isSameOrInside('c:\\users\\ANA\\docs', 'C:\\Users\\ana', w)).toBe(true);
    expect(isSameOrInside('C:\\Users\\ana', 'C:\\Users\\ana', w)).toBe(true);
    expect(isSameOrInside('C:\\Users\\anna', 'C:\\Users\\ana', w)).toBe(false);
    expect(isSameOrInside('D:\\Users\\ana', 'C:\\Users\\ana', w)).toBe(false);
  });

  it('treats an unknown folder as containing nothing', () => {
    expect(isSameOrInside('C:\\Share', '', w)).toBe(false);
    expect(isSameOrInside('', 'C:\\Share', w)).toBe(false);
  });
});

describe('evaluateShareRoot', () => {
  it('refuses anything that is not an absolute folder', () => {
    for (const root of ['', 'Share', 'C:', '.\\Share']) expect(judge(root), root).toEqual({ ok: false, reason: 'not-absolute' });
  });

  it('refuses a whole drive or network share', () => {
    for (const root of ['C:\\', 'D:\\', '\\\\nas\\media']) expect(judge(root), root).toEqual({ ok: false, reason: 'drive-root' });
  });

  it('refuses the home folder and anything holding it, in any case', () => {
    for (const root of ['C:\\Users\\ana', 'C:\\Users', 'c:\\USERS\\Ana\\']) {
      expect(judge(root), root).toEqual({ ok: false, reason: 'home' });
    }
  });

  it('refuses system folders, whether inside them or around them', () => {
    expect(judge('C:\\Windows\\Temp')).toEqual({ ok: false, reason: 'system' });
    expect(judge('C:\\Program Files')).toEqual({ ok: false, reason: 'system' });
    expect(judge('D:\\Tools', { systemRoots: ['D:\\Tools\\App'] })).toEqual({ ok: false, reason: 'system' });
  });

  it("refuses app data, and any folder holding this app's own data wherever it lives", () => {
    expect(judge('C:\\Users\\ana\\AppData\\Roaming\\SomeGame')).toEqual({ ok: false, reason: 'app-data' });
    expect(judge('C:\\Users\\ana\\AppData')).toEqual({ ok: false, reason: 'app-data' });
    expect(judge('D:\\Portable', { userData: 'D:\\Portable\\chickadee-data' })).toEqual({ ok: false, reason: 'app-data' });
  });

  it('refuses a folder overlapping the download folder in either direction', () => {
    expect(judge('C:\\Users\\ana\\Downloads')).toEqual({ ok: false, reason: 'overlap-downloads' });
    expect(judge('C:\\Users\\ana\\Downloads\\Share')).toEqual({ ok: false, reason: 'overlap-downloads' });
    expect(judge('D:\\Stuff', { downloadDir: 'D:\\Stuff\\Incoming' })).toEqual({ ok: false, reason: 'overlap-downloads' });
  });

  it('allows a broad personal folder with a warning, but not a folder inside one', () => {
    expect(judge('C:\\Users\\ana\\Documents')).toEqual({ ok: true, warning: 'broad' });
    expect(judge('C:\\Users\\ana\\documents\\')).toEqual({ ok: true, warning: 'broad' });
    expect(judge('C:\\Users\\ana\\Documents\\Mods')).toEqual({ ok: true });
    expect(judge('D:\\Games\\Mods')).toEqual({ ok: true });
  });

  it('checks the drive before anything the drive contains', () => {
    expect(judge('C:\\', { downloadDir: 'C:\\Downloads' })).toEqual({ ok: false, reason: 'drive-root' });
  });

  it('does not refuse everything when a folder is unknown', () => {
    const blank: ShareRootContext = { home: '', appData: ['', ''], userData: '', systemRoots: [''], broadFolders: [''], downloadDir: '' };
    expect(evaluateShareRoot('D:\\Share', blank, w)).toEqual({ ok: true });
  });
});

describe('skipReason', () => {
  it('leaves out dot-named entries unless hidden files are included', () => {
    expect(skipReason('.env', false)).toBe('hidden');
    expect(skipReason('.git', false)).toBe('hidden');
    expect(skipReason('.env', true)).toBeNull();
  });

  it('always leaves out system and temporary names, whatever their case', () => {
    for (const name of ['desktop.ini', 'Thumbs.db', 'ehthumbs.db', '$RECYCLE.BIN', 'System Volume Information', '~$Report.docx', 'movie.mp4.part', 'setup.TMP', 'x.crdownload']) {
      expect(skipReason(name, true), name).toBe('system');
    }
  });

  it('keeps ordinary names, including ones that merely contain a temporary suffix', () => {
    for (const name of ['notes.txt', 'part.txt', 'file.partial', 'tmp', 'a.part.zip']) expect(skipReason(name, false), name).toBeNull();
  });
});

describe('isCloudOnly', () => {
  it('flags a file with a real size over no allocated blocks', () => {
    expect(isCloudOnly(507_000, 0)).toBe(true);
    expect(isCloudOnly(4097, 0)).toBe(true);
  });

  it('keeps small files NTFS stores inside the MFT record, which also report no blocks', () => {
    expect(isCloudOnly(50, 0)).toBe(false);
    expect(isCloudOnly(4096, 0)).toBe(false);
    expect(isCloudOnly(0, 0)).toBe(false);
  });

  it('keeps a hydrated file', () => {
    expect(isCloudOnly(507_000, 1024)).toBe(false);
  });
});

type FakeEntry = { kind: 'file'; size: number; mtimeMs?: number; blocks?: number } | { kind: 'dir' } | { kind: 'link' };

/** A tree keyed by '/'-joined paths under the root 'R'; a missing stat is a file that vanished mid-scan. */
function fakeIo(tree: Record<string, FakeEntry>, opts: { unreadable?: string[]; vanished?: string[] } = {}): ScanIo {
  return {
    join: (...parts) => parts.join('/'),
    readdir: async (dir) => {
      if (opts.unreadable?.includes(dir)) throw new Error('EACCES');
      const prefix = `${dir}/`;
      const names = new Map<string, FakeEntry>();
      for (const [key, entry] of Object.entries(tree)) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (!rest.includes('/')) names.set(rest, entry);
      }
      // Deliberately unsorted: the scan orders the listing itself.
      return [...names].reverse().map(([name, entry]): ScanDirent => ({
        name,
        isFile: entry.kind === 'file',
        isDirectory: entry.kind === 'dir',
      }));
    },
    stat: async (file) => {
      const entry = tree[file];
      if (!entry || entry.kind !== 'file' || opts.vanished?.includes(file)) throw new Error('ENOENT');
      return { size: entry.size, mtimeMs: entry.mtimeMs ?? 1000, blocks: entry.blocks ?? 8 };
    },
  };
}

const BIDI_NAME = `photo${String.fromCharCode(0x202e)}gpj.exe`;

const TREE: Record<string, FakeEntry> = {
  'R/b.txt': { kind: 'file', size: 2 },
  'R/a.txt': { kind: 'file', size: 1 },
  'R/sub': { kind: 'dir' },
  'R/sub/c.txt': { kind: 'file', size: 3 },
  'R/sub/deeper': { kind: 'dir' },
  'R/sub/deeper/d.txt': { kind: 'file', size: 4 },
  'R/.env': { kind: 'file', size: 5 },
  'R/.git': { kind: 'dir' },
  'R/.git/config': { kind: 'file', size: 6 },
  'R/junction': { kind: 'link' },
  'R/desktop.ini': { kind: 'file', size: 7 },
  'R/cloud.bin': { kind: 'file', size: 500_000, blocks: 0 },
  'R/tiny.txt': { kind: 'file', size: 50, blocks: 0 },
  [`R/${BIDI_NAME}`]: { kind: 'file', size: 8 },
  'R/gone.txt': { kind: 'file', size: 9 },
};

describe('scanShare', () => {
  it('lists plain files breadth-first in name order and counts everything it leaves out', async () => {
    const scan = await scanShare('R', false, fakeIo(TREE, { vanished: ['R/gone.txt'] }));
    expect(scan.entries.map((e) => e.path)).toEqual(['a.txt', 'b.txt', 'tiny.txt', 'sub/c.txt', 'sub/deeper/d.txt']);
    expect(scan.bytes).toBe(1 + 2 + 50 + 3 + 4);
    expect(scan.skipped).toEqual({ hidden: 2, links: 1, system: 1, cloud: 1, invalid: 2 });
    expect([...scan.dirs].sort()).toEqual(['sub', 'sub/deeper']);
    expect(scan.truncated).toBe(false);
  });

  it('walks dot-named folders only when hidden files are included', async () => {
    const scan = await scanShare('R', true, fakeIo(TREE));
    expect(scan.entries.map((e) => e.path)).toContain('.git/config');
    expect(scan.entries.map((e) => e.path)).toContain('.env');
    expect(scan.skipped.hidden).toBe(0);
  });

  it('never follows a link, even one named like a folder', async () => {
    const scan = await scanShare('R', false, fakeIo({ 'R/linked': { kind: 'link' }, 'R/linked/secret.txt': { kind: 'file', size: 1 } }));
    expect(scan.entries).toEqual([]);
    expect(scan.skipped.links).toBe(1);
  });

  it('skips an unreadable subfolder but fails on an unreadable root', async () => {
    const tree: Record<string, FakeEntry> = { 'R/locked': { kind: 'dir' }, 'R/locked/x.txt': { kind: 'file', size: 1 }, 'R/ok.txt': { kind: 'file', size: 1 } };
    const scan = await scanShare('R', false, fakeIo(tree, { unreadable: ['R/locked'] }));
    expect(scan.entries.map((e) => e.path)).toEqual(['ok.txt']);
    await expect(scanShare('R', false, fakeIo(tree, { unreadable: ['R'] }))).rejects.toThrow();
  });

  it("fills the caller's folder set as it walks", async () => {
    const dirs = new Set<string>();
    await scanShare('R', false, fakeIo(TREE), dirs);
    expect(dirs.has('sub/deeper')).toBe(true);
  });

  it('stops at the file cap, keeping the top of the tree, and says so', async () => {
    const tree: Record<string, FakeEntry> = {};
    for (let i = 0; i <= MAX_SHARED_FOLDER_FILES; i += 1) tree[`R/f${String(i).padStart(5, '0')}.txt`] = { kind: 'file', size: 1 };
    tree['R/zz'] = { kind: 'dir' };
    tree['R/zz/late.txt'] = { kind: 'file', size: 1 };
    const scan = await scanShare('R', false, fakeIo(tree));
    expect(scan.entries).toHaveLength(MAX_SHARED_FOLDER_FILES);
    expect(scan.truncated).toBe(true);
    expect(scan.entries.some((e) => e.path.startsWith('zz/'))).toBe(false);
  });
});

describe('serializeCatalog', () => {
  const scanOf = async (tree: Record<string, FakeEntry>) => scanShare('R', false, fakeIo(tree));

  it('gives an unchanged tree the same revision, in the shape a conditional request accepts', async () => {
    const a = serializeCatalog(await scanOf(TREE));
    const b = serializeCatalog(await scanOf(TREE));
    expect(a.rev).toBe(b.rev);
    expect(sanitizeSharedFolderRev(a.rev)).toBe(a.rev);
    expect(new TextDecoder().decode(a.bytes)).toBe(new TextDecoder().decode(b.bytes));
  });

  it('changes the revision when a size, a time or the truncation changes', async () => {
    const base = serializeCatalog(await scanOf(TREE)).rev;
    expect(serializeCatalog(await scanOf({ ...TREE, 'R/a.txt': { kind: 'file', size: 99 } })).rev).not.toBe(base);
    expect(serializeCatalog(await scanOf({ ...TREE, 'R/a.txt': { kind: 'file', size: 1, mtimeMs: 2000 } })).rev).not.toBe(base);
    const truncated = { ...(await scanOf(TREE)), truncated: true };
    expect(serializeCatalog(truncated).rev).not.toBe(base);
  });

  // The shape the requester's parseCatalog reads (sharedFolderCatalog.test.ts pins the other side).
  it('writes compact rows with times floored to the millisecond', async () => {
    const scan = await scanOf({ 'R/a.txt': { kind: 'file', size: 1, mtimeMs: 1234.9 }, 'R/sub': { kind: 'dir' }, 'R/sub/b.txt': { kind: 'file', size: 2 } });
    const { rev, bytes } = serializeCatalog(scan);
    expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual({
      v: 1,
      rev,
      truncated: false,
      files: [
        ['a.txt', 1, 1234],
        ['sub/b.txt', 2, 1000],
      ],
    });
  });
});
