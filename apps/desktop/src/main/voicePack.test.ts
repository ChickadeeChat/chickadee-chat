import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin']);
    expect(await pack.status()).toMatchObject({ state: 'ready' });
  });

  it('leaves no final file on a hash mismatch and reports the error', async () => {
    serve({ 'a.bin': 'tampered'.repeat(100) });
    const status = await pack.download();
    expect(status).toMatchObject({ state: 'missing', received: 0, error: expect.any(String) });
    expect(onChange.mock.calls.at(-1)![0]).toEqual(status);
    expect(readdirSync(voicePackDir())).toEqual([]);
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
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin']);
  });

  it('removes the files', async () => {
    serve();
    await pack.download();
    expect(await pack.remove()).toMatchObject({ state: 'missing' });
    expect(readdirSync(voicePackDir())).toEqual([]);
  });
});
