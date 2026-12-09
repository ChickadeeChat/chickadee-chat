import { EventEmitter } from 'node:events';
import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  log: [] as string[],
  settings: { closeBehavior: 'quit', hostOnly: false },
  hosting: false,
  notices: [] as string[],
  answer: 0,
}));

const rec = (name: string) => () => void env.log.push(name);

vi.mock('electron', () => ({
  app: { quit: () => env.log.push('quit') },
  dialog: {
    showMessageBox: () => {
      env.log.push('prompt');
      return Promise.resolve({ response: env.answer });
    },
  },
  shell: { openExternal: (url: string) => env.log.push(`openExternal:${url}`) },
}));
vi.mock('./mainWindow', () => ({
  oneDialogAtATime: (open: () => unknown) => open(),
  revealMainWindow: rec('reveal'),
  pushToRenderer: rec('push'),
  setMainWindow: (w: unknown) => env.log.push(`setMainWindow:${w}`),
}));
vi.mock('./settings', () => ({ getSettings: () => env.settings }));
vi.mock('./localSignaling', () => ({ isHosting: () => env.hosting, releaseServedRecords: rec('releaseServedRecords') }));
vi.mock('./stageWindow', () => ({
  stageWindowOptions: (d: { frameName: string }) => (d.frameName === STAGE_WINDOW_NAME ? { width: 1 } : null),
  attachStageWindow: rec('attachStageWindow'),
  closeStageWindow: rec('closeStageWindow'),
}));
vi.mock('./hotkeys', () => ({ handleBeforeInput: rec('input'), stopHotkeys: rec('stopHotkeys') }));
vi.mock('./tray', () => ({ showHostTray: rec('showHostTray') }));
vi.mock('./screenShare', () => ({ releaseScreenShare: rec('releaseScreenShare') }));
vi.mock('./fileTransfer', () => ({ releaseFileSaves: rec('releaseFileSaves') }));
vi.mock('./sharedFolder', () => ({ closeSharedFolderHandles: rec('closeSharedFolderHandles') }));
vi.mock('./soundboardLibrary', () => ({ abortClipWrites: rec('abortClipWrites') }));
vi.mock('./chatImageCache', () => ({ abortChatImageWrites: rec('abortChatImageWrites') }));
vi.mock('./notifications', () => ({ showNotification: rec('notify') }));
vi.mock('./speech', () => ({ stopSpeechHost: rec('stopSpeechHost') }));
vi.mock('./autoUpdate', () => ({ resumeUnattendedUpdate: rec('resumeUnattendedUpdate') }));
vi.mock('./jsonStore', () => ({ takeStoreNotices: () => env.notices }));
vi.mock('./windowManager', () => ({ attachWindowGeometry: rec('attachWindowGeometry') }));

type OpenHandler = (details: { url: string; frameName: string }) => unknown;

class FakeWindow extends EventEmitter {
  destroyed = false;
  minimized = false;
  visible = true;
  openHandler!: OpenHandler;
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: (fn: OpenHandler) => {
      this.openHandler = fn;
    },
  });
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  isVisible() { return this.visible; }
  showInactive() { env.log.push('showInactive'); }
  minimize() { env.log.push('minimize'); }
  hide() { env.log.push('hide'); }
  reload() { env.log.push('reload'); }
}

type Lifecycle = typeof import('./mainWindowLifecycle');
let lifecycle: Lifecycle;
let win: FakeWindow;

async function setup(opts: { settings?: Partial<typeof env.settings>; hosting?: boolean; notices?: string[]; minimize?: boolean } = {}): Promise<void> {
  env.log = [];
  env.settings = { closeBehavior: 'quit', hostOnly: false, ...opts.settings };
  env.hosting = opts.hosting ?? false;
  env.notices = opts.notices ?? [];
  env.answer = 0;
  vi.resetModules();
  lifecycle = await import('./mainWindowLifecycle');
  win = new FakeWindow();
  lifecycle.attachMainWindow(win as never, { minimize: opts.minimize ?? false });
  env.log = [];
}

const closeWindow = (): { prevented: boolean } => {
  const e = { prevented: false, preventDefault() { this.prevented = true; } };
  win.emit('close', e);
  return e;
};
const crash = (reason: string): void => void win.webContents.emit('render-process-gone', {}, { reason });
const flush = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0));

const HOLDS = ['closeStageWindow', 'closeSharedFolderHandles', 'releaseScreenShare', 'releaseFileSaves', 'abortChatImageWrites', 'abortClipWrites'];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('render-process-gone', () => {
  it('reloads on a first crash', async () => {
    await setup();
    crash('crashed');
    expect(env.log).toEqual(['releaseServedRecords', 'reload']);
  });

  it('asks on a second crash within 60 s, with the holds released and the window revealed first', async () => {
    await setup();
    crash('crashed');
    vi.advanceTimersByTime(59_999);
    env.log = [];
    crash('oom');
    expect(env.log).toEqual(['releaseServedRecords', ...HOLDS, 'reveal', 'prompt']);
  });

  it('reloads after the Reload answer', async () => {
    await setup();
    crash('crashed');
    crash('crashed');
    env.log = [];
    await flush();
    expect(env.log).toEqual(['reload']);
  });

  it('quits after the Quit answer', async () => {
    await setup();
    env.answer = 1;
    crash('crashed');
    crash('crashed');
    env.log = [];
    await flush();
    expect(env.log).toEqual(['quit']);
  });

  it('reloads again 60 s after the last recovery reload', async () => {
    await setup();
    crash('crashed');
    vi.advanceTimersByTime(60_000);
    env.log = [];
    crash('crashed');
    expect(env.log).toEqual(['releaseServedRecords', 'reload']);
  });

  it('only releases the served records while quitting', async () => {
    await setup();
    lifecycle.markQuitting();
    crash('crashed');
    expect(env.log).toEqual(['releaseServedRecords']);
  });

  it('only releases the served records on a clean exit', async () => {
    await setup();
    crash('clean-exit');
    expect(env.log).toEqual(['releaseServedRecords']);
  });
});

describe('close', () => {
  it('hides under close-to-tray, with no notice', async () => {
    await setup({ settings: { closeBehavior: 'tray' } });
    expect(closeWindow().prevented).toBe(true);
    expect(env.log).toEqual(['hide']);
  });

  it('hides while hosting under close-to-quit and notifies once', async () => {
    await setup({ hosting: true });
    expect(closeWindow().prevented).toBe(true);
    expect(env.log).toEqual(['hide', 'notify']);
    env.log = [];
    expect(closeWindow().prevented).toBe(true);
    expect(env.log).toEqual(['hide']);
  });

  it('is not prevented while quitting', async () => {
    await setup({ settings: { closeBehavior: 'tray' } });
    lifecycle.markQuitting();
    expect(closeWindow().prevented).toBe(false);
    expect(env.log).toEqual([]);
  });

  it('is not prevented under host-only', async () => {
    await setup({ settings: { closeBehavior: 'tray', hostOnly: true }, hosting: true });
    expect(closeWindow().prevented).toBe(false);
    expect(env.log).toEqual([]);
  });
});

describe('closed', () => {
  it('under host-only releases the holds, stops the hotkeys and speech, shows the host tray and resumes the update', async () => {
    await setup({ settings: { hostOnly: true } });
    win.emit('closed');
    expect(env.log).toEqual([
      'setMainWindow:null',
      'releaseServedRecords',
      ...HOLDS,
      'stopHotkeys',
      'stopSpeechHost',
      'showHostTray',
      'resumeUnattendedUpdate',
    ]);
  });

  it('otherwise only clears the main window and releases the served records', async () => {
    await setup();
    win.emit('closed');
    expect(env.log).toEqual(['setMainWindow:null', 'releaseServedRecords']);
  });

  it('does the same while quitting under host-only', async () => {
    await setup({ settings: { hostOnly: true } });
    lifecycle.markQuitting();
    win.emit('closed');
    expect(env.log).toEqual(['setMainWindow:null', 'releaseServedRecords']);
  });
});

describe('navigation', () => {
  it('did-navigate releases the holds and the served records', async () => {
    await setup();
    win.webContents.emit('did-navigate');
    expect(env.log).toEqual([...HOLDS, 'releaseServedRecords']);
  });

  it('will-navigate is prevented', async () => {
    await setup();
    const e = { prevented: false, preventDefault() { this.prevented = true; } };
    win.webContents.emit('will-navigate', e);
    expect(e.prevented).toBe(true);
  });
});

describe('window open handler', () => {
  const open = (url: string, frameName = ''): unknown => win.openHandler({ url, frameName });

  it('allows the stage window with its options', async () => {
    await setup();
    expect(open('about:blank', STAGE_WINDOW_NAME)).toEqual({ action: 'allow', overrideBrowserWindowOptions: { width: 1 } });
    expect(env.log).toEqual([]);
  });

  it.each(['https://example.com/a', 'http://example.com/a'])('sends %s to the OS and denies it in the page', async (url) => {
    await setup();
    expect(open(url)).toEqual({ action: 'deny' });
    expect(env.log).toEqual([`openExternal:${url}`]);
  });

  it.each(['file:///C:/Windows/system32/calc.exe', 'ms-msdt:/id', 'not a url'])('denies %s without calling the OS', async (url) => {
    await setup();
    expect(open(url)).toEqual({ action: 'deny' });
    expect(env.log).toEqual([]);
  });
});

describe('initial reveal', () => {
  it('reveals on ready-to-show', async () => {
    await setup();
    win.emit('ready-to-show');
    expect(env.log).toEqual(['reveal']);
  });

  it('shows inactive and minimizes on ready-to-show when minimize is set', async () => {
    await setup({ minimize: true });
    win.emit('ready-to-show');
    expect(env.log).toEqual(['showInactive', 'minimize']);
  });

  it('reveals at 4 s when ready-to-show never fires', async () => {
    await setup();
    vi.advanceTimersByTime(3_999);
    expect(env.log).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(env.log).toEqual(['reveal']);
  });

  it('reveals once when ready-to-show comes before 4 s', async () => {
    await setup();
    win.emit('ready-to-show');
    vi.advanceTimersByTime(10_000);
    expect(env.log).toEqual(['reveal']);
  });
});

describe('store notices', () => {
  it('opens one warning dialog on the first show', async () => {
    await setup({ notices: ['a', 'b'] });
    win.emit('show');
    win.emit('show');
    expect(env.log.filter((l) => l === 'prompt')).toHaveLength(1);
  });

  it('opens none without notices', async () => {
    await setup();
    win.emit('show');
    expect(env.log.filter((l) => l === 'prompt')).toHaveLength(0);
  });
});
