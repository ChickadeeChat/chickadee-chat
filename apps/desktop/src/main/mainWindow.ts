import type { BrowserWindow } from 'electron';
import type { EventArgs, EventChannel } from '../ipc/channels';

/**
 * The one reference main keeps to the window. It imports nothing of main's, so
 * every module reaches the window here without an import cycle.
 */
let current: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow | null): void {
  current = win;
}

/** Null once the window is destroyed. */
export function getMainWindow(): BrowserWindow | null {
  return current && !current.isDestroyed() ? current : null;
}

/** Dropped while no window is alive. */
export function pushToRenderer<C extends EventChannel>(channel: C, ...args: EventArgs<C>): void {
  getMainWindow()?.webContents.send(channel, ...args);
}

export function revealMainWindow(): void {
  const win = getMainWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

let dialogs: Promise<unknown> = Promise.resolve();
/**
 * Native dialogs open one after another: a shared-folder download opens its save
 * dialog unprompted, which could otherwise land beside one the user has open.
 */
export function oneDialogAtATime<T>(open: () => Promise<T>): Promise<T> {
  const shown = dialogs.then(open, open);
  dialogs = shown.catch(() => {});
  return shown;
}
