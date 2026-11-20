import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The updater's glue with electron-updater replaced by an emitter: what reaches
 * the renderer, and what a renderer that loads later is told.
 */

const env = vi.hoisted(() => ({
  packaged: true,
  feed: 'https://updates.example.com',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  pushed: [] as unknown[][],
  toast: null as EventEmitter | null,
}));

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return env.packaged;
    },
  },
}));

vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      checkForUpdates: vi.fn(() => Promise.resolve(null)),
      downloadUpdate: vi.fn(() => Promise.resolve([])),
      quitAndInstall: vi.fn(),
    }),
  };
});

vi.mock('./config', () => ({ updateFeedUrl: () => env.feed }));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('./mainWindow', () => ({
  pushToRenderer: (...args: unknown[]) => {
    env.pushed.push(args);
  },
}));

vi.mock('./notifications', async () => {
  const { EventEmitter } = await import('node:events');
  return { showNotification: () => (env.toast = new EventEmitter()) };
});

const FOUND = { version: '1.0.0', releaseNotes: '## 1.0.0\n- New things' };

/** A fresh main process with the updater configured, `packaged` as asked. */
async function setup(packaged = true): Promise<EventEmitter> {
  env.packaged = packaged;
  env.handlers.clear();
  env.pushed = [];
  vi.resetModules();
  const { configureAutoUpdate } = await import('./autoUpdate');
  const { autoUpdater } = await import('electron-updater');
  configureAutoUpdate();
  return autoUpdater as unknown as EventEmitter;
}

const invoke = async (channel: string): Promise<unknown> => env.handlers.get(channel)!({});
const pushedOn = (channel: string): unknown[][] => env.pushed.filter(([c]) => c === channel).map(([, ...args]) => args);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the update card', () => {
  it('hears that a download failed, though nobody asked for the check that found it', async () => {
    const updater = await setup();
    updater.emit('update-available', FOUND);
    await invoke('chickadee:download-update');

    updater.emit('error', new Error('net::ERR_CONNECTION_RESET'));

    expect(pushedOn('chickadee:update-error')).toEqual([['net::ERR_CONNECTION_RESET']]);
    expect(await invoke('chickadee:update-state')).toEqual({ status: 'available', ...FOUND });
  });

  it('hears nothing of a background check that failed', async () => {
    const updater = await setup();

    updater.emit('error', new Error('offline'));

    expect(pushedOn('chickadee:update-error')).toEqual([]);
  });

  it('installs silently and relaunches on Restart & Update, once Windows shows the toast', async () => {
    await setup();
    const { autoUpdater } = await import('electron-updater');

    const installing = invoke('chickadee:install-update');
    await Promise.resolve();
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    env.toast!.emit('show');
    await installing;

    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });
});

describe('a renderer that loads later', () => {
  it('is told what has been found, as it moves on', async () => {
    const updater = await setup();
    expect(await invoke('chickadee:update-state')).toBeNull();

    updater.emit('update-available', FOUND);
    expect(await invoke('chickadee:update-state')).toEqual({ status: 'available', ...FOUND });

    await invoke('chickadee:download-update');
    expect(await invoke('chickadee:update-state')).toEqual({ status: 'downloading', ...FOUND });

    updater.emit('update-downloaded', { version: FOUND.version });
    expect(await invoke('chickadee:update-state')).toEqual({ status: 'downloaded', ...FOUND });
  });

  it('is told nothing was found in a build that does not update', async () => {
    await setup(false);

    expect(await invoke('chickadee:update-state')).toBeNull();
    expect([...env.handlers.keys()]).toEqual(['chickadee:update-state']);
  });

  it('does not update when the build has no feed', async () => {
    env.feed = '';
    await setup();
    env.feed = 'https://updates.example.com';

    expect([...env.handlers.keys()]).toEqual(['chickadee:update-state']);
  });
});
