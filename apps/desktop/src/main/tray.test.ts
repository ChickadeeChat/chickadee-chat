import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { ThumbarIcons } from '../ipc/channels';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  themeListeners: [] as (() => void)[],
  darkTaskbar: true,
  buttons: [] as { icon: string; tooltip: string; click: () => void }[],
  pushed: [] as string[],
  trayImage: '',
  windowOpen: true,
}));

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromDataURL: (url: string) => url },
  nativeTheme: {
    get shouldUseDarkColorsForSystemIntegratedUI() {
      return env.darkTaskbar;
    },
    on: (_event: string, fn: () => void) => env.themeListeners.push(fn),
  },
  Tray: class {
    constructor(image: string) {
      env.trayImage = image;
    }
    setImage(image: string) {
      env.trayImage = image;
    }
    setToolTip() {}
    setContextMenu() {}
    on() {}
  },
  app: {},
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => env.handlers.set(channel, handler),
}));

vi.mock('./mainWindow', () => ({
  getMainWindow: () => (env.windowOpen ? { setThumbarButtons: (b: typeof env.buttons) => (env.buttons = b) } : null),
  pushToRenderer: (channel: string) => env.pushed.push(channel),
}));

const platform = process.platform;
Object.defineProperty(process, 'platform', { value: 'win32' });
afterAll(() => Object.defineProperty(process, 'platform', { value: platform }));

const inked = (ink: string): ThumbarIcons['dark'] => ({ mic: `${ink}:mic`, micOff: `${ink}:micOff`, headphones: `${ink}:headphones`, headphoneOff: `${ink}:headphoneOff` });
const setState = (room: string | null, muted = false, deafened = false) => env.handlers.get('chickadee:set-tray-state')!(null, { room, muted, deafened });
const shown = () => env.buttons.map((b) => [b.icon, b.tooltip]);
const setIcon = () => env.handlers.get('chickadee:set-tray-icon')!(null, 'data:tray', { dark: inked('white'), light: inked('ink') });

beforeEach(async () => {
  vi.resetModules();
  env.handlers.clear();
  env.themeListeners = [];
  env.darkTaskbar = true;
  env.buttons = [];
  env.pushed = [];
  env.trayImage = '';
  env.windowOpen = true;
  (await import('./tray')).configureTray(() => {});
  setIcon();
});

it('shows the crossed headphones in a room while deafened, muted or not, and the crossed mic only while just muted', () => {
  expect(env.trayImage).toBe('data:tray');
  setState('Lobby', true);
  expect(env.trayImage).toBe('white:micOff');
  setIcon();
  expect(env.trayImage).toBe('white:micOff');
  setState('Lobby', true, true);
  expect(env.trayImage).toBe('white:headphoneOff');
  setState('Lobby', false, true);
  expect(env.trayImage).toBe('white:headphoneOff');
  setState('Lobby');
  expect(env.trayImage).toBe('data:tray');
  setState(null, true, true);
  expect(env.trayImage).toBe('data:tray');
});

it('re-inks the tray glyph with the taskbar, and shows the logo again once the window is gone', async () => {
  setState('Lobby', true);
  env.darkTaskbar = false;
  env.themeListeners.forEach((fn) => fn());
  expect(env.trayImage).toBe('ink:micOff');
  env.windowOpen = false;
  await (await import('./tray')).showHostTray();
  expect(env.trayImage).toBe('data:tray');
});

it('shows Mute and Deafen on the thumbnail only while in a room, the glyph following each state', () => {
  expect(shown()).toEqual([]);
  setState('Lobby');
  expect(shown()).toEqual([['white:mic', 'Mute'], ['white:headphones', 'Deafen']]);
  setState('Lobby', true, true);
  expect(shown()).toEqual([['white:micOff', 'Unmute'], ['white:headphoneOff', 'Undeafen']]);
  setState(null, true, true);
  expect(shown()).toEqual([]);
});

it('presses the same toggles as the tray menu', () => {
  setState('Lobby');
  env.buttons.forEach((b) => b.click());
  expect(env.pushed).toEqual(['chickadee:tray-mute', 'chickadee:tray-deafen']);
});

it('re-inks the glyphs when the taskbar turns light', () => {
  setState('Lobby');
  env.darkTaskbar = false;
  env.themeListeners.forEach((fn) => fn());
  expect(shown()[0]).toEqual(['ink:mic', 'Mute']);
});
