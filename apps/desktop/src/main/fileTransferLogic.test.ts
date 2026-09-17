import { describe, expect, it } from 'vitest';
import { availableDirName, availableFileName, resolveRelDir } from './fileTransferLogic';

/** Treat everything in `taken` as already claimed. */
const takenSet = (...taken: string[]) => (candidate: string) => taken.includes(candidate);

describe('availableFileName', () => {
  it('keeps the name when nothing claims it', () => {
    expect(availableFileName('clip.mp4', () => false)).toBe('clip.mp4');
  });

  it('walks Explorer-style suffixes past each collision', () => {
    expect(availableFileName('clip.mp4', takenSet('clip.mp4'))).toBe('clip (2).mp4');
    expect(availableFileName('clip.mp4', takenSet('clip.mp4', 'clip (2).mp4'))).toBe('clip (3).mp4');
  });

  it('sanitizes the suggested name before using it', () => {
    // A peer-supplied name is untrusted. SEPARATORS are what make traversal
    // possible, so those must not survive; dots left in the flattened name are
    // harmless once it can no longer escape its directory.
    const out = availableFileName('../../etc/passwd', () => false);
    expect(out).not.toContain('/');
    expect(out).not.toContain('\\');
    expect(out).toBe('_.._etc_passwd');
  });

  /**
   * A pathological directory could exhaust the suffix range; the timestamp
   * escape is what stops the loop running forever.
   */
  it('falls back to a timestamp once the suffix range is exhausted', () => {
    const out = availableFileName('clip.mp4', () => true, () => 1234567890);
    expect(out).toBe('1234567890-clip.mp4');
  });

  it('the escape hatch still produces a usable name for an empty suggestion', () => {
    const out = availableFileName('', () => true, () => 42);
    expect(out.startsWith('42-')).toBe(true);
    expect(out.length).toBeGreaterThan(3);
  });

  it('asks about the bare candidate name, not a path', () => {
    const asked: string[] = [];
    availableFileName('clip.mp4', (c) => {
      asked.push(c);
      return c === 'clip.mp4';
    });
    expect(asked).toEqual(['clip.mp4', 'clip (2).mp4']);
  });
});

describe('availableDirName', () => {
  it('suffixes the whole name, never splitting at a dot the way a file name is', () => {
    expect(availableDirName('Mods', takenSet('Mods'))).toBe('Mods (2)');
    expect(availableDirName('v1.2', takenSet('v1.2', 'v1.2 (2)'))).toBe('v1.2 (3)');
  });

  it('falls back to a timestamp once the suffix range is exhausted', () => {
    expect(availableDirName('Mods', () => true, () => 7)).toBe('7-Mods');
  });
});

describe('resolveRelDir', () => {
  it('keeps a loose file loose', () => {
    expect(resolveRelDir('', new Map(), () => false)).toEqual([]);
  });

  it('gives a second download of a folder a free name, and keeps one download together', () => {
    const tops = new Map<string, string>();
    const onDisk = takenSet('Mods');
    expect(resolveRelDir('Mods', tops, onDisk)).toEqual(['Mods (2)']);
    // The first file created the folder; later files and a retry must reuse it, not claim another.
    expect(resolveRelDir('Mods/textures', tops, takenSet('Mods', 'Mods (2)'))).toEqual(['Mods (2)', 'textures']);
  });

  it('never hands two folders of one download the same name, even ones that sanitize alike', () => {
    const tops = new Map<string, string>();
    // Nothing is on disk yet: the first folder's name is claimed by this download alone.
    expect(resolveRelDir('.git/objects', tops, () => false)).toEqual(['git', 'objects']);
    expect(resolveRelDir('git', tops, () => false)).toEqual(['git (2)']);
    expect(resolveRelDir('.git', tops, () => false)).toEqual(['git']);
  });

  it('refuses anything that is not a catalog folder', () => {
    for (const rel of ['../up', 'a/../b', '/abs', 'a\b', 'a//b', 'trailing.']) {
      expect(resolveRelDir(rel, new Map(), () => false), rel).toBeNull();
    }
  });

  it('makes every segment a safe file name', () => {
    expect(resolveRelDir('con/aux', new Map(), () => false)).toEqual(
      ['con', 'aux'].map((name) => availableFileName(name, () => false)),
    );
  });
});
