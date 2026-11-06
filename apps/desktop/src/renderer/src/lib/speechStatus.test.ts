// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpeechStatus } from '../../../ipc/channels';

const env = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('./settings', () => ({ writeSetting: env.write }));

const missing: SpeechStatus = { pack: { state: 'missing', bytes: 100, received: 0 }, engine: 'idle' };
const ready: SpeechStatus = { pack: { state: 'ready', bytes: 100, received: 100 }, engine: 'idle' };

let push: (s: SpeechStatus) => void;
const speech = {
  status: vi.fn(),
  onStatus: vi.fn((listener: (s: SpeechStatus) => void) => {
    push = listener;
    return () => {};
  }),
  downloadPack: vi.fn(),
  removePack: vi.fn(),
};

async function boot() {
  vi.resetModules();
  (window as unknown as { chickadee: unknown }).chickadee = { speech };
  return import('./speechStatus');
}

beforeEach(() => {
  vi.clearAllMocks();
  speech.status.mockResolvedValue(missing);
  speech.downloadPack.mockResolvedValue(undefined);
  speech.removePack.mockResolvedValue(undefined);
});

describe('speech status', () => {
  it('asks main once, however many read it, and follows its pushes', async () => {
    const s = await boot();
    const rows = [1, 2, 3].map(() => renderHook(() => s.useSpeechStatus((st) => st?.pack.state ?? null)));
    await act(async () => {});
    expect(speech.status).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => r.result.current)).toEqual(['missing', 'missing', 'missing']);
    act(() => push(ready));
    expect(rows.map((r) => r.result.current)).toEqual(['ready', 'ready', 'ready']);
    expect(s.readSpeechStatus()).toBe(ready);
  });

  it('keeps a push that lands before the first answer', async () => {
    let answer!: (s: SpeechStatus) => void;
    speech.status.mockReturnValue(new Promise((r) => (answer = r)));
    const s = await boot();
    push(ready);
    answer(missing);
    await Promise.resolve();
    expect(s.readSpeechStatus()).toBe(ready);
  });

  it('downloads through main', async () => {
    const s = await boot();
    await s.downloadVoicePack();
    expect(speech.downloadPack).toHaveBeenCalledTimes(1);
  });

  it('turns speak for me off before asking main to remove the pack', async () => {
    const s = await boot();
    await s.removeVoicePack();
    expect(env.write).toHaveBeenCalledWith('speakForMe', false);
    expect(env.write.mock.invocationCallOrder[0]).toBeLessThan(speech.removePack.mock.invocationCallOrder[0]!);
  });
});
