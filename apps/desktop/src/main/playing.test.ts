import { beforeAll, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  products: new Map<string, string | null>(),
  productName: vi.fn((path: string) => env.products.get(path) ?? null),
}));

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() } }));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));
vi.mock('./mainWindow', () => ({ getMainWindow: vi.fn(), oneDialogAtATime: vi.fn() }));
vi.mock('@chickadee/process-loopback', () => ({
  productName: env.productName,
  resolvePidFromHwnd: (hwnd: number) => (hwnd === 42 ? 7 : null),
  processPath: (pid: number) => (pid === 7 ? 'C:\\Games\\Hades\\Hades.exe' : null),
  foregroundWindow: () => ({ pid: 7, covers: true }),
  processNames: () => ['explorer.exe', 'Hades.exe'],
}));

import { configurePlaying, programAt } from './playing';

beforeAll(() => {
  env.products.set('C:\\Games\\Hades\\Hades.exe', 'Hades™');
  env.products.set('C:\\Windows\\explorer.exe', 'Microsoft® Windows® Operating System');
  configurePlaying();
});

describe('programAt', () => {
  it('names a program by its product name without marks, else its file name', () => {
    expect(programAt('C:\\Games\\Hades\\Hades.exe')).toEqual({ path: 'C:\\Games\\Hades\\Hades.exe', name: 'Hades', system: false });
    expect(programAt('D:\\Indie\\Celeste.EXE').name).toBe('Celeste');
  });

  it('marks a part of Windows, named by its file', () => {
    expect(programAt('C:\\Windows\\explorer.exe')).toEqual({ path: 'C:\\Windows\\explorer.exe', name: 'explorer', system: true });
  });

  it('reads each exe once', () => {
    env.productName.mockClear();
    programAt('C:\\Games\\Hades\\Hades.exe');
    expect(env.productName).not.toHaveBeenCalled();
  });
});

describe('the IPC handlers', () => {
  it("scan the running exes and the front window's program", () => {
    expect(env.handlers.get('chickadee:playing-scan')!()).toEqual({
      running: ['explorer.exe', 'Hades.exe'],
      front: { path: 'C:\\Games\\Hades\\Hades.exe', name: 'Hades', system: false, covers: true },
    });
  });

  it("name a shared window's program, and nothing for a screen", () => {
    const windowProgram = env.handlers.get('chickadee:window-program')!;
    expect(windowProgram(null, 'window:42:0')).toMatchObject({ name: 'Hades' });
    expect(windowProgram(null, 'screen:0:0')).toBeNull();
  });
});
