import { describe, expect, it } from 'vitest';
import { availableFileName } from './fileTransferLogic';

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
