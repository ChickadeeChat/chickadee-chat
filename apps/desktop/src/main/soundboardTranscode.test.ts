import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const h = vi.hoisted(() => ({
  window: {} as object | null,
  pushed: [] as unknown[][],
  handler: null as null | ((e: unknown, ...args: unknown[]) => void),
}));

vi.mock('./mainWindow', () => ({
  getMainWindow: () => h.window,
  pushToRenderer: (...args: unknown[]) => h.pushed.push(args),
}));
vi.mock('./ipcHandle', () => ({
  handleSend: (_channel: string, handler: (e: unknown, ...args: unknown[]) => void) => {
    h.handler = handler;
  },
}));

import { ImportError, configureTranscode, importErrorMessage, transcodeClip } from './soundboardTranscode';

let dir: string;
let input: string;
let output: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'transcode-'));
  input = join(dir, 'in.wav');
  output = join(dir, 'out.mp3');
  writeFileSync(input, 'wav-bytes');
  h.window = {};
  h.pushed = [];
  configureTranscode();
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const reply = (...args: unknown[]): void => h.handler?.({}, ...args);
const requestId = (): number => h.pushed[0][1] as number;
const flush = (): Promise<void> => new Promise((r) => setImmediate(r));
const sent = async (): Promise<void> => {
  while (h.pushed.length === 0) await flush();
};

describe('transcodeClip', () => {
  it('round-trips: pushes the bytes and profile, writes the replied mp3', async () => {
    const done = transcodeClip(input, output, 'soundboard');
    await sent();
    expect(h.pushed[0][0]).toBe('chickadee:transcode-request');
    expect(Buffer.from(h.pushed[0][2] as Uint8Array).toString()).toBe('wav-bytes');
    expect(h.pushed[0][3]).toBe('soundboard');
    reply(requestId(), { mp3: new Uint8Array([1, 2, 3]), durationMs: 1234 });
    await expect(done).resolves.toEqual({ outputPath: output, durationMs: 1234 });
    expect([...readFileSync(output)]).toEqual([1, 2, 3]);
  });

  it('rejects with the renderer error message', async () => {
    const done = transcodeClip(input, output, 'sfx');
    await sent();
    reply(requestId(), { error: "Couldn't read this audio file." });
    const err = await done.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect(importErrorMessage(err)).toBe("Couldn't read this audio file.");
  });

  it('maps an unexpected error to generic copy', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(importErrorMessage(new Error("ENOENT: no such file, open 'C:\\x.wav'"))).toBe("Couldn't import this file.");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('ignores an unknown id and malformed replies', async () => {
    const done = transcodeClip(input, output, 'soundboard');
    await sent();
    reply(requestId() + 99, { mp3: new Uint8Array([1]), durationMs: 1 });
    reply('x', { error: 'nope' });
    reply(requestId(), { mp3: 'not bytes', durationMs: 1 });
    reply(requestId(), { mp3: new Uint8Array([1]), durationMs: Number.NaN });
    reply(requestId(), null);
    reply(requestId(), { mp3: new Uint8Array([9]), durationMs: 5 });
    await expect(done).resolves.toMatchObject({ durationMs: 5 });
  });

  it('rejects an input over 16 MB without reading it', async () => {
    const big = join(dir, 'big.wav');
    writeFileSync(big, '');
    const { truncateSync } = await import('node:fs');
    truncateSync(big, 16 * 1024 * 1024 + 1);
    await expect(transcodeClip(big, output, 'soundboard')).rejects.toThrow('File is too large to import (max 16 MB).');
    expect(h.pushed).toHaveLength(0);
  });

  it('rejects when there is no window', async () => {
    h.window = null;
    await expect(transcodeClip(input, output, 'soundboard')).rejects.toThrow('The app window is not available.');
  });

  it('times out after 30 s and ignores a late reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const done = transcodeClip(input, output, 'soundboard');
    const rejected = expect(done).rejects.toThrow('Transcoding timed out.');
    await sent();
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    reply(requestId(), { mp3: new Uint8Array([1]), durationMs: 1 });
    expect(() => readFileSync(output)).toThrow();
  });
});
