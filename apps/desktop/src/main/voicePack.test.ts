import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoicePackStatus } from '../ipc/channels';

const env = vi.hoisted(() => ({
  userData: '',
  fetch: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => env.userData },
  net: { fetch: env.fetch },
}));

import { createVoicePack, voicePackDir, type VoicePack } from './voicePack';
import { PACK_STAMP } from './voicePackLogic';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const contents: Record<string, string> = { 'a.bin': 'alpha'.repeat(100), 'b.bin': 'bravo'.repeat(50) };
const manifest = {
  files: Object.entries(contents).map(([name, text]) => ({ name, bytes: text.length, sha256: sha(text) })),
};
const total = manifest.files.reduce((n, f) => n + f.bytes, 0);

const serve = (override: Record<string, string> = {}): void => {
  env.fetch.mockImplementation(async (url: string) => {
    const file = manifest.files.find((f) => url.endsWith(`/${f.sha256}`))!;
    return new Response(override[file.name] ?? contents[file.name]);
  });
};

describe('voice pack download', () => {
  let pack: VoicePack;
  const onChange = vi.fn();

  beforeEach(() => {
    env.userData = mkdtempSync(join(tmpdir(), 'voice-pack-test-'));
    env.fetch.mockReset();
    onChange.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    pack = createVoicePack(manifest, onChange);
  });

  afterEach(() => rmSync(env.userData, { recursive: true, force: true }));

  it('lands every file and becomes ready', async () => {
    serve();
    expect(await pack.status()).toMatchObject({ state: 'missing', bytes: total });
    expect(await pack.download()).toEqual({ state: 'ready', bytes: total, received: total });
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin', PACK_STAMP]);
    expect(await pack.status()).toMatchObject({ state: 'ready' });
  });

  it('replaces a file whose hash changed at the same size, and only that file', async () => {
    serve();
    await pack.download();
    env.fetch.mockClear();

    const retunedText = 'ALPHA'.repeat(100);
    const retuned = {
      files: manifest.files.map((f) => (f.name === 'a.bin' ? { ...f, sha256: sha(retunedText) } : f)),
    };
    env.fetch.mockImplementation(async () => new Response(retunedText));
    const next = createVoicePack(retuned, onChange);

    expect(await next.status()).toMatchObject({ state: 'missing' });
    expect(await next.download()).toMatchObject({ state: 'ready', received: total });
    expect(env.fetch).toHaveBeenCalledTimes(1);
    expect(env.fetch.mock.calls[0]![0]).toMatch(new RegExp(`/${sha(retunedText)}$`));
    expect(readFileSync(join(voicePackDir(), 'a.bin'), 'utf8')).toBe(retunedText);
  });

  it('re-verifies files with no stamp and fetches none that match', async () => {
    serve();
    await pack.download();
    rmSync(join(voicePackDir(), PACK_STAMP));
    env.fetch.mockClear();

    expect(await pack.status()).toMatchObject({ state: 'missing' });
    expect(await pack.download()).toMatchObject({ state: 'ready', received: total });
    expect(env.fetch).not.toHaveBeenCalled();
  });

  it('is not ready after a download interrupted partway through an update', async () => {
    serve();
    await pack.download();
    const retuned = { files: manifest.files.map((f) => ({ ...f, sha256: sha(`${f.name}-new`) })) };
    env.fetch.mockImplementation(async () => new Response('', { status: 500 }));
    const next = createVoicePack(retuned, onChange);

    expect(await next.download()).toMatchObject({ state: 'missing', error: expect.any(String) });
    expect(existsSync(join(voicePackDir(), PACK_STAMP))).toBe(false);
    expect(await pack.status()).toMatchObject({ state: 'missing' });
  });

  it('leaves no final file on a hash mismatch and reports the error', async () => {
    serve({ 'a.bin': 'tampered'.repeat(100) });
    const status = await pack.download();
    expect(status).toMatchObject({ state: 'missing', received: 0, error: expect.any(String) });
    expect(onChange.mock.calls.at(-1)![0]).toEqual(status);
    expect(readdirSync(voicePackDir())).toEqual([]);
  });

  it('stops reading a file past its listed size', async () => {
    const over = new Uint8Array(manifest.files[0]!.bytes + 1);
    env.fetch.mockImplementation(async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(over) })));
    expect(await pack.download()).toMatchObject({ state: 'missing', error: expect.any(String) });
    expect(readdirSync(voicePackDir())).toEqual([]);
  });

  it('fails a download whose server goes silent mid-file, rather than leaving it running', async () => {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    env.fetch.mockImplementation(async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => void (body = c) })));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const settled = vi.fn();
    const running = pack.download().then(settled);
    try {
      while (env.fetch.mock.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(expect.objectContaining({ state: 'missing' })));
    } finally {
      vi.useRealTimers();
      try {
        body.error(new Error('test over'));
      } catch {
        // Already ended by a download that gave up.
      }
      await running;
    }
  });

  it('shares one download between concurrent calls', async () => {
    serve();
    await Promise.all([pack.download(), pack.download()]);
    expect(env.fetch).toHaveBeenCalledTimes(manifest.files.length);
  });

  it('reports non-decreasing progress and a final status', async () => {
    serve();
    await pack.download();
    const received = onChange.mock.calls.map(([status]) => (status as VoicePackStatus).received);
    expect(received.length).toBeGreaterThan(0);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(onChange.mock.calls.at(-1)![0]).toMatchObject({ state: 'ready', received: total });
  });

  it('removes stray files before downloading', async () => {
    serve();
    mkdirSync(voicePackDir(), { recursive: true });
    writeFileSync(join(voicePackDir(), 'old.onnx'), 'x');
    writeFileSync(join(voicePackDir(), 'a.bin.part'), 'x');
    await pack.download();
    expect(existsSync(join(voicePackDir(), 'old.onnx'))).toBe(false);
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin', PACK_STAMP]);
  });

  it('removes the files', async () => {
    serve();
    await pack.download();
    expect(await pack.remove()).toMatchObject({ state: 'missing' });
    expect(readdirSync(voicePackDir())).toEqual([]);
  });
});
