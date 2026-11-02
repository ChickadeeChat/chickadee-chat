import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoicePackStatus } from '../ipc/channels';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  userData: '',
  fetch: vi.fn(),
  push: vi.fn(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => env.userData },
  net: { fetch: env.fetch },
}));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    env.handlers.set(channel, handler);
  },
}));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push }));

import { configureVoicePack, voicePackDir } from './voicePack';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const contents: Record<string, string> = { 'a.bin': 'alpha'.repeat(100), 'b.bin': 'bravo'.repeat(50) };
const manifest = {
  files: Object.entries(contents).map(([name, text]) => ({ name, bytes: text.length, sha256: sha(text) })),
};
const total = manifest.files.reduce((n, f) => n + f.bytes, 0);

const call = (channel: string): Promise<VoicePackStatus> => env.handlers.get(channel)!({}) as Promise<VoicePackStatus>;
const serve = (override: Record<string, string> = {}): void => {
  env.fetch.mockImplementation(async (url: string) => {
    const file = manifest.files.find((f) => url.endsWith(`/${f.sha256}`))!;
    return new Response(override[file.name] ?? contents[file.name]);
  });
};

describe('voice pack download', () => {
  beforeEach(() => {
    env.userData = mkdtempSync(join(tmpdir(), 'voice-pack-test-'));
    env.fetch.mockReset();
    env.push.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureVoicePack(manifest);
  });

  afterEach(() => rmSync(env.userData, { recursive: true, force: true }));

  it('lands every file and becomes ready', async () => {
    serve();
    expect(await call('chickadee:voice-pack-status')).toMatchObject({ state: 'missing', bytes: total });
    expect(await call('chickadee:voice-pack-download')).toEqual({ state: 'ready', bytes: total, received: total });
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin']);
    expect(await call('chickadee:voice-pack-status')).toMatchObject({ state: 'ready' });
  });

  it('leaves no final file on a hash mismatch and reports the error', async () => {
    serve({ 'a.bin': 'tampered'.repeat(100) });
    const status = await call('chickadee:voice-pack-download');
    expect(status).toMatchObject({ state: 'missing', received: 0, error: expect.any(String) });
    expect(readdirSync(voicePackDir())).toEqual([]);
  });

  it('shares one download between concurrent calls', async () => {
    serve();
    await Promise.all([call('chickadee:voice-pack-download'), call('chickadee:voice-pack-download')]);
    expect(env.fetch).toHaveBeenCalledTimes(manifest.files.length);
  });

  it('pushes non-decreasing progress and a final status', async () => {
    serve();
    await call('chickadee:voice-pack-download');
    const received = env.push.mock.calls.map(([, status]) => (status as VoicePackStatus).received);
    expect(received.length).toBeGreaterThan(0);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(env.push.mock.calls.at(-1)![1]).toMatchObject({ state: 'ready', received: total });
  });

  it('removes stray files before downloading', async () => {
    serve();
    mkdirSync(voicePackDir(), { recursive: true });
    writeFileSync(join(voicePackDir(), 'old.onnx'), 'x');
    writeFileSync(join(voicePackDir(), 'a.bin.part'), 'x');
    await call('chickadee:voice-pack-download');
    expect(existsSync(join(voicePackDir(), 'old.onnx'))).toBe(false);
    expect(readdirSync(voicePackDir()).sort()).toEqual(['a.bin', 'b.bin']);
  });

  it('removes the files', async () => {
    serve();
    await call('chickadee:voice-pack-download');
    expect(await call('chickadee:voice-pack-remove')).toMatchObject({ state: 'missing' });
    expect(readdirSync(voicePackDir())).toEqual([]);
  });
});
