import { describe, expect, it } from 'vitest';
import type { BrowserWindow } from 'electron';
import { getMainWindow, pushToRenderer, revealMainWindow, setMainWindow } from './mainWindow';

/** A window that records what main did to it. `electron` needs no mock: the module imports only its types. */
function fakeWindow(state: { destroyed?: boolean; minimized?: boolean; visible?: boolean } = {}) {
  const did: string[] = [];
  const win = {
    isDestroyed: () => state.destroyed ?? false,
    isMinimized: () => state.minimized ?? false,
    isVisible: () => state.visible ?? true,
    restore: () => did.push('restore'),
    show: () => did.push('show'),
    focus: () => did.push('focus'),
    webContents: { send: (channel: string, ...args: unknown[]) => did.push(`${channel} ${JSON.stringify(args)}`) },
  };
  return { win: win as unknown as BrowserWindow, did };
}

describe('the main window holder', () => {
  it('pushes to the live window, with every argument', () => {
    const { win, did } = fakeWindow();
    setMainWindow(win);
    pushToRenderer('chickadee:system-idle', true);
    pushToRenderer('chickadee:tray-mute');
    expect(getMainWindow()).toBe(win);
    expect(did).toEqual(['chickadee:system-idle [true]', 'chickadee:tray-mute []']);
  });

  it('holds nothing once cleared', () => {
    setMainWindow(fakeWindow().win);
    setMainWindow(null);
    expect(getMainWindow()).toBeNull();
    expect(() => {
      pushToRenderer('chickadee:tray-mute');
      revealMainWindow();
    }).not.toThrow();
  });

  it('treats a destroyed window as gone', () => {
    const { win, did } = fakeWindow({ destroyed: true, minimized: true });
    setMainWindow(win);
    pushToRenderer('chickadee:tray-mute');
    revealMainWindow();
    expect(getMainWindow()).toBeNull();
    expect(did).toEqual([]);
  });

  it('reveals a window minimized or hidden to the tray, and focuses one already showing', () => {
    const minimized = fakeWindow({ minimized: true });
    setMainWindow(minimized.win);
    revealMainWindow();
    expect(minimized.did).toEqual(['restore', 'focus']);

    const hidden = fakeWindow({ visible: false });
    setMainWindow(hidden.win);
    revealMainWindow();
    expect(hidden.did).toEqual(['show', 'focus']);

    const showing = fakeWindow();
    setMainWindow(showing.win);
    revealMainWindow();
    expect(showing.did).toEqual(['focus']);
  });
});
