import { describe, expect, it } from 'vitest';
import { MAX_SHARED_FOLDER_FILES } from '@chickadee/shared';
import { isExecutableName, listFolder, parseCatalog, planDownload, searchCatalog, type Catalog } from './sharedFolderCatalog';

const REV = '0123456789abcdef';
const encode = (files: unknown, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ v: 1, rev: REV, truncated: false, files, ...extra });

describe('parseCatalog', () => {
  it('reads the compact rows into files with their names', () => {
    expect(parseCatalog(encode([['a.txt', 1, 10], ['Mods/x/b.bin', 2, 20]]))).toEqual({
      rev: REV,
      truncated: false,
      files: [
        { path: 'a.txt', name: 'a.txt', size: 1, mtime: 10 },
        { path: 'Mods/x/b.bin', name: 'b.bin', size: 2, mtime: 20 },
      ],
    });
  });

  it('rejects the whole catalog when its envelope is wrong', () => {
    for (const text of [
      'not json',
      'null',
      '[]',
      encode([], { v: 2 }),
      encode([], { rev: 'ABCDEF0123456789' }),
      encode([], { rev: undefined }),
      encode({}),
    ]) {
      expect(parseCatalog(text), text).toBeNull();
    }
  });

  it('drops a bad or repeated row and keeps the rest', () => {
    const bidi = `photo${String.fromCharCode(0x202e)}gpj.exe`;
    const catalog = parseCatalog(
      encode([
        ['ok.txt', 1, 1],
        ['../escape.txt', 1, 1],
        ['C:\\evil.txt', 1, 1],
        [bidi, 1, 1],
        ['neg.txt', -1, 1],
        ['huge.txt', Number.MAX_SAFE_INTEGER, 1],
        ['frac.txt', 1.5, 1],
        ['time.txt', 1, 'yesterday'],
        ['inf.txt', 1, Number.POSITIVE_INFINITY],
        'not-a-row',
        ['ok.txt', 2, 2],
        ['ok2.txt', 0, 0],
      ]),
    );
    expect(catalog?.files.map((f) => f.path)).toEqual(['ok.txt', 'ok2.txt']);
    expect(catalog?.files[0].size).toBe(1);
  });

  it('keeps at most the file cap and reports a longer list as truncated', () => {
    const rows = Array.from({ length: MAX_SHARED_FOLDER_FILES + 5 }, (_, i) => [`f${i}.txt`, 1, 1]);
    const catalog = parseCatalog(encode(rows));
    expect(catalog?.files).toHaveLength(MAX_SHARED_FOLDER_FILES);
    expect(catalog?.truncated).toBe(true);
    expect(parseCatalog(encode([], { truncated: true }))?.truncated).toBe(true);
    expect(parseCatalog(encode([], { truncated: 'yes' }))?.truncated).toBe(false);
  });
});

const CATALOG: Catalog = {
  rev: REV,
  truncated: false,
  files: [
    { path: 'readme.txt', name: 'readme.txt', size: 5, mtime: 1 },
    { path: 'Mods/a.pak', name: 'a.pak', size: 10, mtime: 30 },
    { path: 'Mods/textures/t1.png', name: 't1.png', size: 20, mtime: 50 },
    { path: 'Mods/textures/t2.png', name: 't2.png', size: 30, mtime: 40 },
    { path: 'Saves/slot1.sav', name: 'slot1.sav', size: 7, mtime: 2 },
  ],
};

describe('listFolder', () => {
  it('lists the root with each subfolder rolled up', () => {
    const view = listFolder(CATALOG, '');
    expect(view.files.map((f) => f.path)).toEqual(['readme.txt']);
    expect(view.folders).toEqual([
      { name: 'Mods', path: 'Mods', files: 3, bytes: 60, mtime: 50 },
      { name: 'Saves', path: 'Saves', files: 1, bytes: 7, mtime: 2 },
    ]);
  });

  it('lists a nested folder, and never a sibling that shares its prefix', () => {
    const catalog: Catalog = { ...CATALOG, files: [...CATALOG.files, { path: 'Mods2/z.txt', name: 'z.txt', size: 1, mtime: 1 }] };
    const view = listFolder(catalog, 'Mods');
    expect(view.files.map((f) => f.path)).toEqual(['Mods/a.pak']);
    expect(view.folders).toEqual([{ name: 'textures', path: 'Mods/textures', files: 2, bytes: 50, mtime: 50 }]);
  });
});

describe('searchCatalog', () => {
  it('matches anywhere in the path, ignoring case, and nothing for a blank query', () => {
    expect(searchCatalog(CATALOG, 'TEXTURES').map((f) => f.name)).toEqual(['t1.png', 't2.png']);
    expect(searchCatalog(CATALOG, '  sav ').map((f) => f.name)).toEqual(['slot1.sav']);
    expect(searchCatalog(CATALOG, '   ')).toEqual([]);
  });
});

describe('planDownload', () => {
  it.fails('merges two picked folders of the same name from different parents into one top folder', () => {
    const catalog: Catalog = {
      rev: REV,
      truncated: false,
      files: [
        { path: 'a/Mods/x.pak', name: 'x.pak', size: 1, mtime: 1 },
        { path: 'b/Mods/y.pak', name: 'y.pak', size: 1, mtime: 1 },
      ],
    };
    const items = planDownload(catalog, ['a/Mods', 'b/Mods'], []);
    // main's resolveRelDir allocates one top folder per requested top name, so equal names share one.
    expect(items.map((item) => item.relDir.split('/')[0])).not.toEqual(['Mods', 'Mods']);
  });

  it('keeps a picked folder under its own name and lands a picked file loose', () => {
    expect(planDownload(CATALOG, ['Mods/textures'], ['readme.txt'])).toEqual([
      { ref: { path: 'Mods/textures/t1.png', size: 20 }, name: 't1.png', relDir: 'textures' },
      { ref: { path: 'Mods/textures/t2.png', size: 30 }, name: 't2.png', relDir: 'textures' },
      { ref: { path: 'readme.txt', size: 5 }, name: 'readme.txt', relDir: '' },
    ]);
  });

  it('keeps the whole tree beneath a top-level folder', () => {
    expect(planDownload(CATALOG, ['Mods'], []).map((item) => item.relDir)).toEqual(['Mods', 'Mods/textures', 'Mods/textures']);
  });

  it('takes a file once when a folder and something inside it are both picked', () => {
    const items = planDownload(CATALOG, ['Mods/textures', 'Mods'], ['Mods/a.pak']);
    expect(items.map((item) => item.ref.path)).toEqual(['Mods/a.pak', 'Mods/textures/t1.png', 'Mods/textures/t2.png']);
    expect(items.every((item) => item.relDir.startsWith('Mods'))).toBe(true);
  });

  it('ignores a pick the catalog no longer holds', () => {
    expect(planDownload(CATALOG, ['Gone'], ['gone.txt'])).toEqual([]);
  });
});

describe('isExecutableName', () => {
  it('flags what runs, installs or mounts when opened, whatever the case', () => {
    for (const name of ['setup.EXE', 'install.msi', 'run.bat', 'script.ps1', 'game.iso', 'link.lnk', 'x.appref-ms']) {
      expect(isExecutableName(name), name).toBe(true);
    }
  });

  it('leaves ordinary files, and names that only look like an extension', () => {
    for (const name of ['photo.png', 'notes.txt', 'exe', 'archive.exe.zip', 'README']) {
      expect(isExecutableName(name), name).toBe(false);
    }
  });
});
