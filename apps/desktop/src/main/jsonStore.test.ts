import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLaterVersion, loadJsonStore, takeStoreNotices } from './jsonStore';

const env = vi.hoisted(() => ({ locked: false }));

// A real exclusive lock cannot be taken from Node, which opens files with delete sharing.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      if (env.locked) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
      actual.renameSync(from, to);
    },
  };
});

const GOOD = '{"name":"good"}';
const BACKUP = '{"name":"backup"}';

/** Accepts only an object with a name, as a store's own normalizer would. */
const parse = (raw: unknown): { name: string } | null =>
  raw && typeof (raw as { name?: unknown }).name === 'string' ? (raw as { name: string }) : null;

describe('loadJsonStore', () => {
  let dir: string;
  let path: string;
  let bak: string;
  let logged: ReturnType<typeof vi.spyOn>;

  const load = (version = '1.0.0') => loadJsonStore(path, 'settings', parse, version);
  const setAside = (): string[] =>
    readdirSync(dir)
      .filter((name) => name.includes('.damaged-'))
      .map((name) => readFileSync(join(dir, name), 'utf8'));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'chickadee-store-'));
    path = join(dir, 'settings.json');
    bak = `${path}.bak`;
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    env.locked = false;
    takeStoreNotices();
    logged.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  it('copies a store a later build wrote aside once, then reads it as usual', () => {
    const newer = '{"name":"good","writtenBy":"1.2.0"}';
    writeFileSync(path, newer);

    expect(load('1.0.0').value).toEqual({ name: 'good', writtenBy: '1.2.0' });
    expect(readFileSync(`${path}.newer-1.2.0`, 'utf8')).toBe(newer);
    expect(takeStoreNotices()).toEqual(['Your settings came from a newer Chickadee (1.2.0). A copy is kept as settings.json.newer-1.2.0.']);

    writeFileSync(path, '{"name":"changed","writtenBy":"1.2.0"}');
    load('1.0.0');
    expect(readFileSync(`${path}.newer-1.2.0`, 'utf8')).toBe(newer);
    expect(takeStoreNotices()).toEqual([]);
  });

  it('keeps nothing aside from this build, an earlier one, or a file with no stamp', () => {
    for (const writtenBy of ['1.0.0', '0.9.1', undefined]) {
      writeFileSync(path, JSON.stringify({ name: 'good', writtenBy }));
      load('1.0.0');
    }
    expect(readdirSync(dir).filter((name) => name.includes('.newer-'))).toEqual([]);
    expect(takeStoreNotices()).toEqual([]);
  });

  it('reads a good store, backs it up and reports nothing', () => {
    writeFileSync(path, GOOD);

    expect(load()).toEqual({ value: { name: 'good' }, raw: GOOD, damaged: false, writable: true });
    expect(readFileSync(bak, 'utf8')).toBe(GOOD);
    expect(takeStoreNotices()).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('takes a missing file for a first run, even beside an old backup', () => {
    writeFileSync(bak, BACKUP);

    expect(load()).toEqual({ value: null, raw: null, damaged: false, writable: true });
    expect(takeStoreNotices()).toEqual([]);
    expect(readFileSync(bak, 'utf8')).toBe(BACKUP);
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['an empty file', ''],
    ['JSON the store refuses', '{"other":1}'],
  ])('sets %s aside and restores the backup, on disk as well', (_what, text) => {
    writeFileSync(path, text);
    writeFileSync(bak, BACKUP);

    expect(load()).toEqual({ value: { name: 'backup' }, raw: BACKUP, damaged: true, writable: true });
    expect(setAside()).toEqual([text]);
    expect(readFileSync(path, 'utf8')).toBe(BACKUP);
    expect(takeStoreNotices()).toEqual([expect.stringMatching(/settings.*last launch.*kept as settings\.json\.damaged-/)]);
  });

  it('reads a file a text editor saved with a byte-order mark', () => {
    writeFileSync(path, String.fromCharCode(0xfeff) + GOOD);

    expect(load()).toMatchObject({ value: { name: 'good' }, raw: GOOD, damaged: false });
  });

  it.each([
    ['no backup', null],
    ['an unusable backup', 'also not json'],
  ])('starts fresh with %s and keeps the damaged file', (_what, backup) => {
    writeFileSync(path, 'not json');
    if (backup) writeFileSync(bak, backup);

    expect(load()).toEqual({ value: null, raw: null, damaged: true, writable: true });
    expect(setAside()).toEqual(['not json']);
    expect(existsSync(path)).toBe(false);
    expect(takeStoreNotices()).toEqual([expect.stringMatching(/settings.*started fresh/)]);
  });

  it('counts a failed read as damage too', () => {
    mkdirSync(path);

    expect(load()).toMatchObject({ value: null, damaged: true, writable: true });
    expect(logged.mock.calls.join(' ')).toMatch(/EISDIR/);
  });

  it('reads the backup, but marks the store unwritable, when a file cannot be moved aside', () => {
    writeFileSync(path, 'not json');
    writeFileSync(bak, BACKUP);
    env.locked = true;

    expect(load()).toEqual({ value: { name: 'backup' }, raw: BACKUP, damaged: true, writable: false });
    expect(readFileSync(path, 'utf8')).toBe('not json');
    expect(takeStoreNotices()).toEqual([expect.stringMatching(/settings.*last launch.*won't save/)]);
  });

  it('marks the store unwritable with no backup either, so a first-run save cannot replace the file', () => {
    writeFileSync(path, 'not json');
    env.locked = true;

    expect(load()).toEqual({ value: null, raw: null, damaged: true, writable: false });
    expect(readFileSync(path, 'utf8')).toBe('not json');
  });

  // V8's JSON errors quote the text, and a report's scrub cannot know the keys of a file it could not read.
  it('logs the kind of failure and none of the file', () => {
    writeFileSync(path, 'SECRET-KEY-MATERIAL');

    load();

    expect(logged.mock.calls.join(' ')).toMatch(/settings.*SyntaxError/);
    expect(logged.mock.calls.join(' ')).not.toMatch(/SECRET/);
  });

  it('hands over each notice once', () => {
    writeFileSync(path, 'not json');
    load();

    expect(takeStoreNotices()).toHaveLength(1);
    expect(takeStoreNotices()).toEqual([]);
  });
});

describe('isLaterVersion', () => {
  it('compares major, minor and patch as numbers, ignoring a prerelease suffix', () => {
    expect(isLaterVersion('1.0.0', '0.9.1')).toBe(true);
    expect(isLaterVersion('0.10.0', '0.9.9')).toBe(true);
    expect(isLaterVersion('1.0.1-beta.2', '1.0.0')).toBe(true);
    expect(isLaterVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isLaterVersion('0.9.1', '1.0.0')).toBe(false);
    expect(isLaterVersion('junk', '1.0.0')).toBe(false);
  });
});
