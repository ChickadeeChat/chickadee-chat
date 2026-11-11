import { describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  finishStart: null as (() => void) | null,
  stopCapture: vi.fn(() => Promise.resolve()),
  /** The package's binary is missing, so every call into it throws. */
  noBinary: false,
  /** The capture activates and fails, as an activation timeout does. */
  startFails: false,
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
  resolvePidFromHwnd: () => {
    if (env.noBinary) throw new Error('No native build was found');
    return 42;
  },
  startCapture: () =>
    env.startFails ? Promise.reject(new Error('activation failed')) : new Promise<void>((resolve) => (env.finishStart = resolve)),
  stopCapture: env.stopCapture,
}));

import { desktopCapturer, session } from 'electron';
import { configureScreenShare, releaseScreenShare } from './screenShare';

describe('display media request', () => {
  const SCREEN = { id: 'screen:0:0' };
  const WINDOW = { id: 'window:123:0' };

  /** What main hands getDisplayMedia, given the source picked and what is capturable by then. */
  async function respond(picked: string | null, audio: boolean, capturable: Promise<{ id: string }[]>): Promise<unknown[][]> {
    configureScreenShare();
    if (picked) await env.handlers.get('chickadee:set-share-source')!({}, picked, audio);
    vi.mocked(desktopCapturer.getSources).mockReturnValue(capturable as never);
    const handler = vi.mocked(session.defaultSession.setDisplayMediaRequestHandler).mock.lastCall![0]!;
    const callback = vi.fn();
    handler({} as never, callback);
    await vi.waitFor(() => expect(callback).toHaveBeenCalled());
    return callback.mock.calls;
  }

  it('shares exactly the picked source', async () => {
    expect(await respond(WINDOW.id, false, Promise.resolve([SCREEN, WINDOW]))).toEqual([[{ video: WINDOW, audio: undefined }]]);
  });

  it('carries system audio for a full-display share', async () => {
    expect(await respond(SCREEN.id, true, Promise.resolve([SCREEN, WINDOW]))).toEqual([[{ video: SCREEN, audio: 'loopback' }]]);
  });

  // The picker's list is as old as its opening, and a closed window must never become the whole screen.
  // Its audio arrives out of band, and a loopback track would add everything else the machine plays.
  it('carries no whole-system audio for a window whose own audio is captured', async () => {
    configureScreenShare();
    env.finishStart = null;
    const picked = env.handlers.get('chickadee:set-share-source')!({}, WINDOW.id, true);
    for (let i = 0; i < 10 && !env.finishStart; i += 1) await Promise.resolve();
    env.finishStart!();
    expect(await picked).toBe('process');

    expect(await respond(null, false, Promise.resolve([SCREEN, WINDOW]))).toEqual([[{ video: WINDOW, audio: undefined }]]);

    await releaseScreenShare();
    env.stopCapture.mockClear();
  });

  // The whole-system mix carries the call, so a window that cannot give its own audio shares none.
  it.each([
    ['the capture module cannot load', 'noBinary'],
    ['its capture fails to start', 'startFails'],
  ] as const)('shares a window video-only when %s', async (_why, flag) => {
    env[flag] = true;
    try {
      configureScreenShare();
      expect(await env.handlers.get('chickadee:set-share-source')!({}, WINDOW.id, true)).toBe('none');
      expect(await respond(null, false, Promise.resolve([SCREEN, WINDOW]))).toEqual([[{ video: WINDOW, audio: undefined }]]);
    } finally {
      env[flag] = false;
    }
  });

  it('refuses, and shares nothing else, when the picked source is gone', async () => {
    expect(await respond(WINDOW.id, false, Promise.resolve([SCREEN]))).toEqual([[null]]);
  });

  it('refuses a request no pick came before', async () => {
    expect(await respond(null, false, Promise.resolve([SCREEN, WINDOW]))).toEqual([[null]]);
  });

  it('refuses when the sources cannot be listed', async () => {
    expect(await respond(WINDOW.id, false, Promise.reject(new Error('no sources')))).toEqual([[null]]);
  });

  it('refuses a request after a reload dropped the pick', async () => {
    configureScreenShare();
    await env.handlers.get('chickadee:set-share-source')!({}, WINDOW.id, false);

    await releaseScreenShare();

    expect(await respond(null, false, Promise.resolve([SCREEN, WINDOW]))).toEqual([[null]]);
  });
});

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

  // The renderer that was taking its frames is gone.
  it('a reload stops the capture the last renderer started', async () => {
    configureScreenShare();
    env.finishStart = null;
    env.stopCapture.mockClear();
    const started = env.handlers.get('chickadee:set-share-source')!({}, 'window:123:0', true);
    for (let i = 0; i < 10 && !env.finishStart; i += 1) await Promise.resolve();
    env.finishStart!();
    await started;

    await releaseScreenShare();

    expect(env.stopCapture).toHaveBeenCalledTimes(1);
  });
});
