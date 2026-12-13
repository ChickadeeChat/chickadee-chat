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
  hostOnly: false,
  window: null as object | null,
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

vi.mock('./settings', () => ({ getSettings: () => ({ hostOnly: env.hostOnly }) }));

vi.mock('./mainWindow', () => ({
  getMainWindow: () => env.window,
  pushToRenderer: (...args: unknown[]) => {
    env.pushed.push(args);
  },
}));

vi.mock('./notifications', async () => {
  const { EventEmitter } = await import('node:events');
  return { showNotification: () => (env.toast = new EventEmitter()) };
});

const FOUND = { version: '1.0.0', releaseNotes: '## 1.0.0\n- New things' };
const AVAILABLE = { status: 'available', ...FOUND, error: null };

/** A fresh main process with the updater configured, `packaged` as asked. */
async function setup(packaged = true): Promise<EventEmitter> {
  env.packaged = packaged;
  env.handlers.clear();
  env.pushed = [];
  env.hostOnly = false;
  env.window = null;
  vi.resetModules();
  const { configureAutoUpdate } = await import('./autoUpdate');
  const { autoUpdater } = await import('electron-updater');
  (autoUpdater as unknown as EventEmitter).removeAllListeners();
  vi.mocked(autoUpdater.downloadUpdate).mockClear();
  vi.mocked(autoUpdater.quitAndInstall).mockClear();
  configureAutoUpdate();
  return autoUpdater as unknown as EventEmitter;
}

const invoke = async (channel: string): Promise<unknown> => env.handlers.get(channel)!({});
const pushedSnapshots = (): unknown[] => env.pushed.filter(([c]) => c === 'chickadee:update-changed').map(([, snapshot]) => snapshot);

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

    expect(pushedSnapshots().at(-1)).toEqual({ ...AVAILABLE, error: 'net::ERR_CONNECTION_RESET' });
    expect(await invoke('chickadee:update-state')).toEqual({ ...AVAILABLE, error: 'net::ERR_CONNECTION_RESET' });
  });

  it('starts one download however often it is asked', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    updater.emit('update-available', FOUND);

    await invoke('chickadee:download-update');
    await invoke('chickadee:download-update');

    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('checks nothing on a manual check while a download runs', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    updater.emit('update-available', FOUND);
    await invoke('chickadee:download-update');
    vi.mocked(autoUpdater.checkForUpdates).mockClear();

    await invoke('chickadee:check-for-updates');

    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(pushedSnapshots().at(-1)).toMatchObject({ status: 'downloading' });
  });

  it('checks nothing on a manual check after the download', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    updater.emit('update-available', FOUND);
    await invoke('chickadee:download-update');
    updater.emit('update-downloaded', { version: FOUND.version });
    vi.mocked(autoUpdater.checkForUpdates).mockClear();

    await invoke('chickadee:check-for-updates');

    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(pushedSnapshots().at(-1)).toMatchObject({ status: 'downloaded' });
  });

  it('refuses a download when no update is waiting', async () => {
    await setup();
    const { autoUpdater } = await import('electron-updater');

    await invoke('chickadee:download-update');

    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('tells a manual check that failed', async () => {
    const updater = await setup();
    await invoke('chickadee:check-for-updates');

    updater.emit('error', new Error('offline'));

    expect(pushedSnapshots().at(-1)).toMatchObject({ status: 'error', error: 'offline' });
  });

  it('tells a manual check its progress and that nothing newer exists', async () => {
    const updater = await setup();
    await invoke('chickadee:check-for-updates');
    updater.emit('checking-for-update');
    updater.emit('update-not-available', {});

    expect(pushedSnapshots()).toEqual([
      { status: 'checking', version: null, releaseNotes: null, error: null },
      { status: 'not-available', version: null, releaseNotes: null, error: null },
    ]);
  });

  it('hears nothing of a background check that finds nothing', async () => {
    const updater = await setup();

    updater.emit('checking-for-update');
    updater.emit('update-not-available', {});

    expect(pushedSnapshots()).toEqual([]);
  });

  it('polls again after a failed download', async () => {
    const updater = await setup();
    env.window = {};
    const { autoUpdater } = await import('electron-updater');
    updater.emit('update-available', FOUND);
    await invoke('chickadee:download-update');
    updater.emit('error', new Error('net::ERR_CONNECTION_RESET'));
    vi.mocked(autoUpdater.checkForUpdates).mockClear();

    vi.advanceTimersByTime(4 * 60 * 60 * 1000);

    expect(autoUpdater.checkForUpdates).toHaveBeenCalled();
  });

  it('hears nothing of a background check that failed', async () => {
    const updater = await setup();

    updater.emit('error', new Error('offline'));

    expect(pushedSnapshots()).toEqual([]);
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

describe('unattended, with host only on and no window', () => {
  it('downloads what it finds and installs what it downloaded', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    env.hostOnly = true;

    updater.emit('update-available', FOUND);
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(await invoke('chickadee:update-state')).toEqual({ ...AVAILABLE, status: 'downloading' });

    updater.emit('update-downloaded', { version: FOUND.version });
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('waits for the user while a window is open, or host only is off', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    env.hostOnly = true;
    env.window = {};
    updater.emit('update-available', FOUND);
    updater.emit('update-downloaded', { version: FOUND.version });
    env.window = null;
    env.hostOnly = false;
    updater.emit('update-available', FOUND);
    updater.emit('update-downloaded', { version: FOUND.version });

    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('polls again after a failure', async () => {
    const updater = await setup();
    const { autoUpdater } = await import('electron-updater');
    env.hostOnly = true;
    updater.emit('update-available', FOUND);
    updater.emit('error', new Error('offline'));
    vi.mocked(autoUpdater.checkForUpdates).mockClear();

    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000);

    expect(autoUpdater.checkForUpdates).toHaveBeenCalled();
  });

  it('carries on what the window left undecided when it closes', async () => {
    const updater = await setup();
    const { resumeUnattendedUpdate } = await import('./autoUpdate');
    const { autoUpdater } = await import('electron-updater');
    env.window = {};
    updater.emit('update-available', FOUND);
    env.hostOnly = true;
    resumeUnattendedUpdate();
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();

    env.window = null;
    resumeUnattendedUpdate();
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);

    updater.emit('update-downloaded', { version: FOUND.version });
    vi.mocked(autoUpdater.quitAndInstall).mockClear();
    resumeUnattendedUpdate();
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });
});

describe('a renderer that loads later', () => {
  it('is told what has been found, as it moves on', async () => {
    const updater = await setup();
    expect(await invoke('chickadee:update-state')).toBeNull();

    updater.emit('update-available', FOUND);
    expect(await invoke('chickadee:update-state')).toEqual(AVAILABLE);

    await invoke('chickadee:download-update');
    expect(await invoke('chickadee:update-state')).toEqual({ ...AVAILABLE, status: 'downloading' });

    updater.emit('update-downloaded', { version: FOUND.version });
    expect(await invoke('chickadee:update-state')).toEqual({ ...AVAILABLE, status: 'downloaded' });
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
