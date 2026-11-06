import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  synthesize: vi.fn(),
  voices: vi.fn(),
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('@chickadee/win-tts', () => ({ synthesize: env.synthesize, voices: env.voices }));

import { configureTts } from './tts';

describe('tts IPC', () => {
  beforeEach(() => {
    env.synthesize.mockReset();
    env.voices.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureTts();
  });

  it('synthesizes sanitized arguments', async () => {
    env.synthesize.mockResolvedValue(Buffer.from('RIFF'));
    const wav = await env.handlers.get('chickadee:tts-synthesize')!({}, 'hello', 'v', 9, 9);
    expect(env.synthesize).toHaveBeenCalledWith('hello', 'v', 1.5, 2);
    expect(wav).toEqual(Buffer.from('RIFF'));
  });

  it('skips the engine when there is nothing to say', async () => {
    expect(await env.handlers.get('chickadee:tts-synthesize')!({}, '', '', 1)).toBeNull();
    expect(env.synthesize).not.toHaveBeenCalled();
  });

  it('turns an engine failure into null', async () => {
    env.synthesize.mockRejectedValue(new Error('engine'));
    expect(await env.handlers.get('chickadee:tts-synthesize')!({}, 'hi', '', 1)).toBeNull();
  });

  it('lists no voices when the engine fails', async () => {
    env.voices.mockRejectedValue(new Error('engine'));
    expect(await env.handlers.get('chickadee:tts-voices')!({})).toEqual([]);
  });
});
