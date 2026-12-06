import { EventEmitter } from 'node:events';
import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  settings: { rememberWindowBounds: true, stageWindowBounds: null as unknown, theme: 'dark' },
  saved: [] as unknown[],
  pushed: [] as unknown[],
  inputs: [] as unknown[],
  handlers: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('electron', () => ({
  BrowserWindow: class {},
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
}));
vi.mock('./settings', () => ({
  getSettings: () => env.settings,
  saveSettings: (patch: unknown) => env.saved.push(patch),
}));
vi.mock('./mainWindow', () => ({ pushToRenderer: (_channel: string, state: unknown) => env.pushed.push(state) }));
vi.mock('./ipcHandle', () => ({ handleSend: (channel: string, fn: (...args: unknown[]) => void) => env.handlers.set(channel, fn) }));
vi.mock('./hotkeys', () => ({ handleBeforeInput: (input: unknown) => env.inputs.push(input) }));

const { attachStageWindow, closeStageWindow, registerStageWindowControls, stageWindowOptions } = await import('./stageWindow');

const ASK = { url: 'about:blank', frameName: STAGE_WINDOW_NAME };

class FakeWindow extends EventEmitter {
  minimized = false;
  maximized = false;
  fullScreen = false;
  shownInactive = false;
  webContents = new EventEmitter();
  showInactive() { this.shownInactive = true; }
  isMinimized() { return this.minimized; }
  isMaximized() { return this.maximized; }
  isFullScreen() { return this.fullScreen; }
  setFullScreen(on: boolean) { this.fullScreen = on; }
  minimize() { this.minimized = true; }
  maximize() { this.maximized = true; }
  unmaximize() { this.maximized = false; }
  getNormalBounds() { return { x: 1930, y: 10, width: 800, height: 450 }; }
  close() {
    this.emit('close');
    this.emit('closed');
  }
}

function attach(): FakeWindow {
  const child = new FakeWindow();
  attachStageWindow(child as never);
  return child;
}

beforeEach(() => {
  closeStageWindow();
  env.settings = { rememberWindowBounds: true, stageWindowBounds: null, theme: 'dark' };
  env.saved = [];
  env.pushed = [];
  env.inputs = [];
});

describe('stageWindowOptions', () => {
  it('allows only the stage window, and only one', () => {
    expect(stageWindowOptions(ASK)).toMatchObject({ width: 960, height: 584, frame: false, show: false });
    expect(stageWindowOptions({ url: 'https://example.com', frameName: STAGE_WINDOW_NAME })).toBeNull();
    expect(stageWindowOptions({ url: 'about:blank', frameName: '' })).toBeNull();
    attach();
    expect(stageWindowOptions(ASK)).toBeNull();
  });

  it('reopens where it was, clamped onto a display that is there, unless window memory is off', () => {
    env.settings.stageWindowBounds = { x: 1930, y: 10, width: 800, height: 450 };
    expect(stageWindowOptions(ASK)).toMatchObject({ x: 1120, y: 10, width: 800, height: 450 });
    env.settings.rememberWindowBounds = false;
    expect(stageWindowOptions(ASK)).toMatchObject({ width: 960, height: 584 });
    expect(stageWindowOptions(ASK)).not.toHaveProperty('x');
  });
});

describe('attachStageWindow', () => {
  it('shows without taking focus, and tells the renderer each change and its close', () => {
    const child = attach();
    expect(child.shownInactive).toBe(true);
    child.minimized = true;
    child.emit('minimize');
    child.close();
    expect(env.pushed).toEqual([{ visible: false, fullScreen: false }, null]);
    expect(stageWindowOptions(ASK)).not.toBeNull();
  });

  it('saves its rect on close, but not a minimized one or with window memory off', () => {
    attach().close();
    const minimized = attach();
    minimized.minimized = true;
    minimized.close();
    env.settings.rememberWindowBounds = false;
    attach().close();
    expect(env.saved).toEqual([{ stageWindowBounds: { x: 1930, y: 10, width: 800, height: 450 } }]);
  });

  it('F11 toggles full screen and Escape leaves it, and keybinds still see every key', () => {
    const child = attach();
    const key = (key: string) => {
      const event = { preventDefault: vi.fn() };
      child.webContents.emit('before-input-event', event, { type: 'keyDown', key });
      return event.preventDefault;
    };
    expect(key('Escape')).not.toHaveBeenCalled();
    key('F11');
    expect(child.fullScreen).toBe(true);
    key('Escape');
    expect(child.fullScreen).toBe(false);
    expect(env.inputs).toHaveLength(3);
  });
});

describe('stage window controls', () => {
  it('act on the stage window, and on nothing once it is gone', () => {
    registerStageWindowControls();
    const control = env.handlers.get('chickadee:stage-window-control')!;
    const child = attach();
    control({}, 'maximize');
    expect(child.maximized).toBe(true);
    control({}, 'maximize');
    expect(child.maximized).toBe(false);
    control({}, 'fullscreen');
    expect(child.fullScreen).toBe(true);
    control({}, 'minimize');
    expect(child.minimized).toBe(true);
    child.close();
    control({}, 'fullscreen');
    expect(child.fullScreen).toBe(true);
  });
});
