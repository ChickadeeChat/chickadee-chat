import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FULL_WIDTH, DEFAULT_HEIGHT } from './windowSize';

/**
 * The compact dock's mode state, end to end: Electron, the IPC registration and
 * settings faked, driven through the handlers the renderer sends to. A fake
 * window records what main last asked of it. windowSize.test.ts proves the
 * sizing rules; this proves the transitions that apply them.
 */

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
  settings: {} as Record<string, unknown>,
  /** Normal bounds, the widths of the size constraints, the maximize state, and how often main set the bounds. */
  win: { bounds: { x: 0, y: 0, width: 0, height: 0 }, min: 0, max: 0, maximized: false, setBoundsCalls: 0 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  /** The window's own event listeners, as attachWindowGeometry registers them. */
  listeners: new Map<string, (() => void)[]>(),
  /** Every width pushed to the renderer. */
  pushed: [] as unknown[],
  /** A cap below the window's width resizes it at once and fires 'resize' (not measured on Windows 11, which waits). */
  capResizes: false,
  window: null as unknown,
}));

vi.mock('electron', () => {
  const window = {
    getBounds: () => ({ ...env.win.bounds }),
    setBounds: (b: Rect) => {
      env.win.bounds = { ...b };
      env.win.setBoundsCalls++;
    },
    on: (event: string, listener: () => void) => {
      env.listeners.set(event, [...(env.listeners.get(event) ?? []), listener]);
    },
    isDestroyed: () => false,
    isMinimized: () => false,
    setSize: (width: number, height: number) => {
      env.win.bounds = { ...env.win.bounds, width, height };
    },
    center: () => {
      const b = env.win.bounds;
      env.win.bounds = { ...b, x: (env.workArea.width - b.width) / 2, y: (env.workArea.height - b.height) / 2 };
    },
    setMinimumSize: (width: number) => {
      env.win.min = width;
    },
    setMaximumSize: (width: number) => {
      env.win.max = width;
      if (!env.capResizes || width === 0 || env.win.bounds.width <= width) return;
      env.win.bounds = { ...env.win.bounds, width };
      for (const listener of env.listeners.get('resize') ?? []) listener();
    },
    setMaximizable: () => {},
    isMaximized: () => env.win.maximized,
    maximize: () => {
      env.win.maximized = true;
    },
    unmaximize: () => {
      env.win.maximized = false;
    },
  };
  env.window = window;
  return {
    BrowserWindow: { fromWebContents: () => window },
    screen: { getDisplayMatching: () => ({ workArea: env.workArea }) },
  };
});

vi.mock('./ipcHandle', () => ({
  handleSend: (channel: string, handler: (...args: unknown[]) => void) => {
    env.handlers.set(channel, handler);
  },
}));

vi.mock('./settings', () => ({
  getSettings: () => env.settings,
  saveSettings: (partial: Record<string, unknown>) => Object.assign(env.settings, partial),
}));

vi.mock('./mainWindow', () => ({
  pushToRenderer: (_channel: string, payload: unknown) => env.pushed.push(payload),
  revealMainWindow: () => {},
}));

// Window px at UI Scale 1, as computeDockBounds builds them: the 280 sidebar, an
// inner panel, the elastic outer one, an 8px gutter each, plus the dock's own.
/** A 400px inner panel beside a 280px outer one. */
const DOCK = { width: 984, min: 816, max: 1264, panelCount: 2 };
/** What Reset layout leaves: both panels at 280. */
const RESET_DOCK = { width: 864, min: 696, max: 1144, panelCount: 2 };

/** A fresh main process with a normal window in full view. */
async function setup(maximized = false): Promise<void> {
  env.handlers.clear();
  env.listeners.clear();
  env.pushed = [];
  env.capResizes = false;
  env.settings = { uiScale: 1, rememberWindowBounds: false };
  Object.assign(env.win, { bounds: { x: 200, y: 100, width: 1500, height: 900 }, min: 0, max: 0, maximized, setBoundsCalls: 0 });
  vi.resetModules();
  const { attachWindowGeometry, registerWindowControls } = await import('./windowManager');
  registerWindowControls();
  attachWindowGeometry(env.window as Parameters<typeof attachWindowGeometry>[0]);
}

function send(channel: string, ...args: unknown[]): void {
  const handler = env.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  handler({ sender: {} }, ...args);
}

/** The user drags the window's OS edge to `width`. */
function edgeDrag(width: number): void {
  env.win.bounds = { ...env.win.bounds, width };
  for (const listener of env.listeners.get('resize') ?? []) listener();
}

describe('the compact dock', () => {
  it('follows a balance drag, which moves the range but not the width', async () => {
    await setup();
    send('chickadee:window-set-compact', true, DOCK);

    // 100px from the inner panel to the outer: the same total, a floor 100px lower.
    send('chickadee:window-set-compact', true, { ...DOCK, min: DOCK.min - 100, max: DOCK.max - 100 });

    expect(env.win).toMatchObject({ min: DOCK.min - 100, max: DOCK.max - 100 });
    expect(env.win.bounds.width).toBe(DOCK.width);
  });

  it('takes an edge-dragged width as its own, so a dock back at the old width still applies', async () => {
    await setup();
    send('chickadee:window-set-compact', true, DOCK);
    edgeDrag(DOCK.width + 40);
    expect(env.pushed).toEqual([DOCK.width + 40]);

    // Reset layout, say: the renderer asks for the width the dock had before the drag.
    send('chickadee:window-set-compact', true, DOCK);

    expect(env.win.bounds.width).toBe(DOCK.width);
  });

  it('re-applies nothing when told the width the window reported', async () => {
    await setup();
    send('chickadee:window-set-compact', true, DOCK);
    edgeDrag(DOCK.width + 40);
    const calls = env.win.setBoundsCalls;

    send('chickadee:window-set-compact', true, { ...DOCK, width: DOCK.width + 40 });

    expect(env.win.setBoundsCalls).toBe(calls);
  });
});

describe('an overlay closing over the dock', () => {
  it('hands the renderer no width a resizing cap passes through on the way back', async () => {
    await setup();
    send('chickadee:window-set-compact', true, DOCK);
    send('chickadee:window-set-overlay-expand', DOCK.max + 200);
    env.capResizes = true;

    send('chickadee:window-set-overlay-expand', 0);

    expect(env.pushed).toEqual([]);
    expect(env.win.bounds.width).toBe(DOCK.width);
  });
});

describe('Reset layout while docked', () => {
  it('resets both modes, and leaves Settings its width until it closes', async () => {
    await setup(true);
    send('chickadee:window-set-compact', true, DOCK);
    send('chickadee:window-set-overlay-expand', 960);

    send('chickadee:window-reset-position');
    send('chickadee:window-set-compact', true, RESET_DOCK);
    expect(env.win.bounds.width).toBe(DEFAULT_FULL_WIDTH);

    send('chickadee:window-set-overlay-expand', 0);
    expect(env.win).toMatchObject({ min: RESET_DOCK.min, max: RESET_DOCK.max });
    expect(env.win.bounds.width).toBe(RESET_DOCK.width);

    send('chickadee:window-set-compact', false);
    expect(env.win.bounds).toEqual({
      x: (env.workArea.width - DEFAULT_FULL_WIDTH) / 2,
      y: (env.workArea.height - DEFAULT_HEIGHT) / 2,
      width: DEFAULT_FULL_WIDTH,
      height: DEFAULT_HEIGHT,
    });
    expect(env.win.maximized).toBe(false);
  });

  it('restores a dock the reset left unchanged', async () => {
    await setup();
    send('chickadee:window-set-compact', true, RESET_DOCK);
    send('chickadee:window-set-overlay-expand', 960);

    send('chickadee:window-reset-position');
    send('chickadee:window-set-overlay-expand', 0);

    expect(env.win.bounds.width).toBe(RESET_DOCK.width);
  });
});
