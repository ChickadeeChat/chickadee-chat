import { win32 } from 'node:path';
import { dialog } from 'electron';
import { foregroundWindow, processNames, processPath, productName, resolvePidFromHwnd } from '@chickadee/process-loopback';
import type { Program } from '../ipc/channels';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, oneDialogAtATime } from './mainWindow';
import { parseHwndFromWindowSourceId } from './screenShareLogic';

// Every Windows component names this product, so it marks a part of Windows, never a game.
const WINDOWS_PRODUCT = /windows.*operating system/i;

const programs = new Map<string, Program>();

/** What a status calls the exe: its product name without marks, else its file name. Cached: one exe, one answer. */
export function programAt(path: string): Program {
  let program = programs.get(path);
  if (!program) {
    const product = productName(path)?.replace(/[®™©]/g, '').trim() ?? '';
    const system = WINDOWS_PRODUCT.test(product);
    program = { path, name: (!system && product) || win32.basename(path).replace(/\.exe$/i, ''), system };
    programs.set(path, program);
  }
  return program;
}

/** Loads the native module only when called: Playing status costs nothing while it is off. */
export function configurePlaying(): void {
  handleInvoke('chickadee:playing-scan', () => {
    const front = foregroundWindow();
    const path = front && processPath(front.pid);
    return { running: processNames(), front: path ? { ...programAt(path), covers: front.covers } : null };
  });

  handleInvoke('chickadee:window-program', (_e, sourceId) => {
    const hwnd = parseHwndFromWindowSourceId(sourceId);
    const pid = hwnd === null ? null : resolvePidFromHwnd(hwnd);
    const path = pid === null ? null : processPath(pid);
    return path ? programAt(path) : null;
  });

  handleInvoke('chickadee:pick-program', async () => {
    const win = getMainWindow();
    if (!win) return null;
    const { canceled, filePaths } = await oneDialogAtATime(() =>
      dialog.showOpenDialog(win, { title: 'Choose a game', properties: ['openFile'], filters: [{ name: 'Programs', extensions: ['exe'] }] }),
    );
    return canceled || !filePaths[0] ? null : programAt(filePaths[0]);
  });
}
