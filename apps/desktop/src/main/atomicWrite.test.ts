import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atomicWriteFileSync } from './atomicWrite';

describe('atomicWriteFileSync', () => {
  let dir: string;
  let target: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'chickadee-atomic-'));
    target = join(dir, 'settings.json');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates the file when it does not exist yet', () => {
    atomicWriteFileSync(target, '{"a":1}');
    expect(readFileSync(target, 'utf8')).toBe('{"a":1}');
  });

  it('replaces an existing file wholesale', () => {
    writeFileSync(target, '{"old":true,"padding":"aaaaaaaaaaaaaaaaaaaa"}');
    atomicWriteFileSync(target, '{"new":1}');
    expect(readFileSync(target, 'utf8')).toBe('{"new":1}');
  });

  it('leaves no temp file behind on success', () => {
    atomicWriteFileSync(target, 'x');
    expect(existsSync(`${target}.tmp`)).toBe(false);
  });

  it('handles content larger than one write buffer', () => {
    const big = 'y'.repeat(2_000_000);
    atomicWriteFileSync(target, big);
    expect(readFileSync(target, 'utf8')).toHaveLength(big.length);
  });

  it('rethrows and leaves the previous file intact when the write fails', () => {
    writeFileSync(target, '{"survivor":true}');
    // A directory where the temp file wants to be makes openSync(tmp, 'w') fail,
    // standing in for any mid-write IO error.
    mkdirSync(`${target}.tmp`);
    expect(() => atomicWriteFileSync(target, '{"lost":true}')).toThrow();
    expect(readFileSync(target, 'utf8')).toBe('{"survivor":true}');
  });

  it('rethrows when the containing directory does not exist', () => {
    expect(() => atomicWriteFileSync(join(dir, 'nope', 'settings.json'), '{}')).toThrow();
  });
});
