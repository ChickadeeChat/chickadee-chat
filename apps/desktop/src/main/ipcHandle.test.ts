import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const env = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  page: {},
}));

vi.mock('electron', () => {
  const register = (channel: string, listener: Listener) => env.listeners.set(channel, listener);
  return { ipcMain: { handle: register, on: register } };
});
vi.mock('./mainWindow', () => ({ getMainWindow: () => ({ webContents: env.page }) }));

const top = { parent: null };

let ipc: typeof import('./ipcHandle');
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.resetModules();
  env.listeners.clear();
  ipc = await import('./ipcHandle');
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('ipcHandle', () => {
  it("answers the main window's top frame", async () => {
    const send = vi.fn();
    ipc.handleInvoke('chickadee:speech-load', () => true);
    ipc.handleSend('chickadee:window-minimize', send);
    const event = { sender: env.page, senderFrame: top };

    expect(await env.listeners.get('chickadee:speech-load')!(event)).toBe(true);
    env.listeners.get('chickadee:window-minimize')!(event);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    ['a subframe', () => ({ sender: env.page, senderFrame: { parent: top } })],
    ['another page', () => ({ sender: {}, senderFrame: top })],
    ['a frame that is gone', () => ({ sender: env.page, senderFrame: null })],
  ])('refuses %s', (_name, event) => {
    const invoke = vi.fn(() => true);
    const send = vi.fn();
    ipc.handleInvoke('chickadee:speech-load', invoke);
    ipc.handleSend('chickadee:window-minimize', send);

    expect(() => env.listeners.get('chickadee:speech-load')!(event())).toThrow('refused');
    env.listeners.get('chickadee:window-minimize')!(event());
    expect(invoke).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('logs each refused channel once', () => {
    ipc.handleSend('chickadee:window-minimize', () => {});
    const event = { sender: {}, senderFrame: top };

    env.listeners.get('chickadee:window-minimize')!(event);
    env.listeners.get('chickadee:window-minimize')!(event);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('[ipc] refused chickadee:window-minimize');
  });
});
