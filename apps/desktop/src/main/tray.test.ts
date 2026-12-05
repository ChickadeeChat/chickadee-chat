import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { ThumbarIcons } from '../ipc/channels';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  themeListeners: [] as (() => void)[],
  darkTaskbar: true,
  buttons: [] as { icon: string; tooltip: string; click: () => void }[],
  pushed: [] as string[],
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
    setImage() {}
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
  getMainWindow: () => ({ setThumbarButtons: (b: typeof env.buttons) => (env.buttons = b) }),
  pushToRenderer: (channel: string) => env.pushed.push(channel),
}));

const platform = process.platform;
Object.defineProperty(process, 'platform', { value: 'win32' });
afterAll(() => Object.defineProperty(process, 'platform', { value: platform }));

const inked = (ink: string): ThumbarIcons['dark'] => ({ mic: `${ink}:mic`, micOff: `${ink}:micOff`, headphones: `${ink}:headphones`, headphoneOff: `${ink}:headphoneOff` });
const setState = (room: string | null, muted = false, deafened = false) => env.handlers.get('chickadee:set-tray-state')!(null, { room, muted, deafened });
const shown = () => env.buttons.map((b) => [b.icon, b.tooltip]);

beforeEach(async () => {
  vi.resetModules();
  env.handlers.clear();
  env.themeListeners = [];
  env.darkTaskbar = true;
  env.buttons = [];
  env.pushed = [];
  (await import('./tray')).configureTray(() => {});
  env.handlers.get('chickadee:set-tray-icon')!(null, 'data:tray', { dark: inked('white'), light: inked('ink') });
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
