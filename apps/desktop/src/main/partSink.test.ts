import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rename } from 'node:fs/promises';
import { createPartSink, type PartSink } from './partSink';

let dir = '';
let sink: PartSink;
/** Resolves the landing in progress, when a test holds landings. */
let hold: Promise<void> | null = null;

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const at = (name: string): string => join(dir, name);
const list = (): string[] => readdirSync(dir).sort();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chickadee-sink-'));
  hold = null;
  sink = createPartSink(async (key, partPath, finalPath) => {
    if (hold) await hold;
    if (key === 'bad') throw new Error('refused');
    await rename(partPath, finalPath);
  });
});

afterEach(async () => {
  // Not destroy(): a stream it ends before its async open still creates its .part, mid-rmSync.
  await sink.abortAll();
  rmSync(dir, { recursive: true, force: true });
});

describe('createPartSink', () => {
  it('shows the final name only once the write has landed', async () => {
    expect(sink.open('k', at('a.txt'))).toBe(true);
    await sink.write('k', bytes('par'));
    await sink.write('k', bytes('tial'));
    expect(list()).toEqual(['a.txt.part']);
    expect(sink.pathOf('k')).toBe(at('a.txt'));

    expect(await sink.end('k')).toBe(at('a.txt'));

    expect(sink.pathOf('k')).toBeUndefined();
    expect(list()).toEqual(['a.txt']);
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('partial');
  });

  it('a landing that fails leaves no .part and frees the key', async () => {
    sink.open('bad', at('a.txt'));
    await sink.write('bad', bytes('bytes'));

    await expect(sink.end('bad')).rejects.toThrow('refused');

    expect(list()).toEqual([]);
    expect(sink.open('bad', at('a.txt'))).toBe(true);
  });

  it('holds the key and the final path until the landing settles', async () => {
    let release!: () => void;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    sink.open('k', at('a.txt'));
    await sink.write('k', bytes('bytes'));
    const landing = sink.end('k');
    await new Promise((resolve) => setImmediate(resolve));

    expect(sink.open('k', at('b.txt'))).toBe(false);
    expect(sink.open('other', at('a.txt'))).toBe(false);
    expect(sink.holds(at('a.txt'))).toBe(true);

    release();
    await landing;
    expect(sink.holds(at('a.txt'))).toBe(false);
    expect(sink.open('k', at('b.txt'))).toBe(true);
  });

  it('an abort frees the key at once and removes the .part', async () => {
    sink.open('k', at('a.txt'));
    await sink.write('k', bytes('bytes'));

    const aborting = sink.abort('k');
    expect(sink.open('k', at('b.txt'))).toBe(true);
    await aborting;

    expect(existsSync(at('a.txt.part'))).toBe(false);
    expect(existsSync(at('a.txt'))).toBe(false);
  });

  it('an abort during a landing leaves the key held until the landing settles', async () => {
    let release!: () => void;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    sink.open('k', at('a.txt'));
    await sink.write('k', bytes('bytes'));
    const landing = sink.end('k').catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));

    const aborting = sink.abort('k');
    const reopened = sink.open('k', at('a.txt'));
    release();
    await Promise.all([landing, aborting]);

    expect(reopened).toBe(false);
  });

  it('abortAll frees every key at once and removes every .part', async () => {
    sink.open('k1', at('a.txt'));
    sink.open('k2', at('b.txt'));
    await sink.write('k1', bytes('bytes'));

    const aborting = sink.abortAll();
    expect(sink.open('k1', at('c.txt'))).toBe(true);
    expect(sink.open('k2', at('d.txt'))).toBe(true);
    await aborting;

    expect(existsSync(at('a.txt.part'))).toBe(false);
    expect(existsSync(at('b.txt.part'))).toBe(false);
  });

  it('a stream error fails that chunk, every later one and the end, then frees the key', async () => {
    sink.open('k', join(dir, 'missing', 'a.txt'));

    await expect(sink.write('k', bytes('bytes'))).rejects.toThrow();
    await expect(sink.write('k', bytes('bytes'))).rejects.toThrow();
    await expect(sink.end('k')).rejects.toThrow();

    expect(sink.open('k', at('a.txt'))).toBe(true);
  });

  it('refuses a chunk that is not bytes, and any key never opened', async () => {
    sink.open('k', at('a.txt'));

    await expect(sink.write('k', 'text')).rejects.toThrow('invalid chunk');
    await expect(sink.write('nope', bytes('bytes'))).rejects.toThrow('unknown write');
    await expect(sink.end('nope')).rejects.toThrow('unknown write');
    await expect(sink.abort('nope')).resolves.toBeUndefined();
  });

  it('destroy removes every open .part at once', async () => {
    sink.open('k1', at('a.txt'));
    sink.open('k2', at('b.txt'));
    await sink.write('k1', bytes('bytes'));
    await sink.write('k2', bytes('bytes'));

    sink.destroy();

    expect(list()).toEqual([]);
  });
});
