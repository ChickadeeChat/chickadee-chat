import { describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  finishStart: null as (() => void) | null,
  stopCapture: vi.fn(() => Promise.resolve()),
}));

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  desktopCapturer: { getSources: vi.fn() },
  session: { defaultSession: { setDisplayMediaRequestHandler: vi.fn() } },
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('./mainWindow', () => ({ pushToRenderer: vi.fn() }));

vi.mock('@chickadee/process-loopback', () => ({
  resolvePidFromHwnd: () => 42,
  startCapture: () => new Promise<void>((resolve) => (env.finishStart = resolve)),
  stopCapture: env.stopCapture,
}));

import { configureScreenShare } from './screenShare';

describe('screen share audio capture', () => {
  // A stop that lands while the native capture is still starting must run after
  // it, or the capture outlives the pick that was abandoned.
  it('a stop arriving during startCapture still stops the capture', async () => {
    configureScreenShare();
    const set = env.handlers.get('chickadee:set-share-source')!;
    const stop = env.handlers.get('chickadee:stop-screen-audio-capture')!;

    const started = set({}, 'window:123:0', true);
    await Promise.resolve();
    const stopped = stop({});
    await Promise.resolve();
    // let the chained set-share-source reach startCapture
    for (let i = 0; i < 10 && !env.finishStart; i += 1) await Promise.resolve();
    env.finishStart!();
    await Promise.all([started, stopped]);

    expect(env.stopCapture).toHaveBeenCalledTimes(1);
  });
});
