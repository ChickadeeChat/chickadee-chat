import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openRotatingLog, type RotatingLog } from './rotatingLog';

describe('openRotatingLog', () => {
  let dir: string;
  let path: string;
  let rotated: string;
  let log: RotatingLog | undefined;

  // Writes flush asynchronously, so each check polls until the file says what it should.
  const read = (p: string): string | null => (existsSync(p) ? readFileSync(p, 'utf8') : null);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'chickadee-log-'));
    path = join(dir, 'chickadee.log');
    rotated = join(dir, 'chickadee.1.log');
  });

  afterEach(async () => {
    log?.end();
    log = undefined;
    await rm(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('appends each line', async () => {
    log = openRotatingLog(path, rotated, 100);
    log.write('one');
    log.write('two');
    await vi.waitFor(() => expect(read(path)).toBe('one\ntwo\n'));
  });

  // Each `lineN` is 6 bytes with its newline, so two exactly fill a 12-byte file.
  it('moves the full file aside, replacing the older one, and goes on in a fresh file', async () => {
    writeFileSync(rotated, 'older\n');
    log = openRotatingLog(path, rotated, 12);
    for (const n of [1, 2, 3]) log.write(`line${n}`);
    await vi.waitFor(() => {
      expect(read(rotated)).toBe('line1\nline2\n');
      expect(read(path)).toBe('line3\n');
    });
  });

  it('counts a file left from an earlier run toward the cap', async () => {
    writeFileSync(path, 'x'.repeat(10));
    log = openRotatingLog(path, rotated, 12);
    log.write('line1');
    await vi.waitFor(() => {
      expect(read(rotated)).toBe('x'.repeat(10));
      expect(read(path)).toBe('line1\n');
    });
  });

  it('never rotates an empty file, so an oversized first line stays', async () => {
    log = openRotatingLog(path, rotated, 10);
    log.write('x'.repeat(50));
    await vi.waitFor(() => expect(read(path)).toBe(`${'x'.repeat(50)}\n`));
    expect(read(rotated)).toBeNull();
    log.write('y');
    await vi.waitFor(() => {
      expect(read(rotated)).toBe(`${'x'.repeat(50)}\n`);
      expect(read(path)).toBe('y\n');
    });
  });

  it('keeps every line when a rotation fails, and tries again only after another maxBytes', async () => {
    mkdirSync(rotated);
    log = openRotatingLog(path, rotated, 12);
    for (const n of [1, 2, 3]) log.write(`line${n}`);
    rmSync(rotated, { recursive: true });
    log.write('line4');
    await vi.waitFor(() => expect(read(path)).toBe('line1\nline2\nline3\nline4\n'));
    expect(read(rotated)).toBeNull();
    log.write('line5');
    await vi.waitFor(() => {
      expect(read(rotated)).toBe('line1\nline2\nline3\nline4\n');
      expect(read(path)).toBe('line5\n');
    });
  });

  it('drops a write after end()', async () => {
    log = openRotatingLog(path, rotated, 100);
    log.write('one');
    log.end();
    log.write('two');
    await vi.waitFor(() => expect(read(path)).toBe('one\n'));
  });
});
