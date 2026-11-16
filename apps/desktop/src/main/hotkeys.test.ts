import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, Input } from 'electron';
import type { KeyBinding } from '../ipc/channels';

/**
 * The hotkey glue, end to end, with the keyboard hook and the IPC registration faked.
 * hotkeyLogic.test.ts proves each matching rule in isolation; this proves what
 * main does with them, which id is reported, on which edge, and what the two
 * dispatch paths do to EACH OTHER, which is where a bug here would live.
 *
 * What main deliberately does NOT know is hold-vs-toggle: it reports a press and
 * a release, and useKeybinds.test.tsx proves what each of them means.
 *
 * `electron` needs no mock: hotkeys.ts imports only its types.
 */

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  onKey: undefined as ((e: unknown) => void) | undefined,
  /** 'start' / 'stop' on the native hook, in order. */
  hook: [] as string[],
  /** The hook cannot install, as when its binary is quarantined. */
  hookFails: false,
  /** Virtual keys that read up. */
  up: new Set<number>(),
  /** Calls to isKeyDown. */
  reads: 0,
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

/** The scan codes `acceleratorToScanCode` yields for the keys these tests bind. */
const KEYCODE = { F5: 63, F6: 64, F7: 65, A: 30, B: 48 };

vi.mock('@chickadee/win-keyhook', () => ({
  start: (fn: (e: unknown) => void) => {
    if (env.hookFails) throw new Error('SetWindowsHookExW(WH_KEYBOARD_LL) failed');
    env.onKey = fn;
    env.hook.push('start');
  },
  stop: () => env.hook.push('stop'),
  isKeyDown: (vk: number) => {
    env.reads += 1;
    return !env.up.has(vk);
  },
}));

interface Mods {
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

const bind = (id: string, key: string, global = true): KeyBinding => ({ id, key, global });

async function setup() {
  env.handlers.clear();
  env.onKey = undefined;
  env.hook.length = 0;
  vi.resetModules();
  const mod = await import('./hotkeys');

  const sent: string[] = [];
  const win = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: { id: string; edge: string }) =>
        sent.push(`${channel === 'chickadee:keybind-edge' ? '' : `${channel}!`}${payload.id}:${payload.edge}`),
    },
  } as unknown as BrowserWindow;
  const { setMainWindow } = await import('./mainWindow');
  setMainWindow(win);
  mod.registerHotkeys();

  /** Main's answer: whether a global binding has no hook. */
  const set = (bindings: KeyBinding[]): unknown => env.handlers.get('chickadee:set-keybinds')?.(null, bindings);
  /** The system-wide path. */
  const hookDown = (code: number, m: Mods = {}): void =>
    env.onKey?.({ code, vk: code, down: true, ctrl: !!m.ctrl, alt: !!m.alt, shift: !!m.shift });
  const hookUp = (code: number, m: Mods = {}): void =>
    env.onKey?.({ code, vk: code, down: false, ctrl: !!m.ctrl, alt: !!m.alt, shift: !!m.shift });
  /** The focused path, which Electron drives while the window has focus. */
  const input = (code: string, type: 'keyDown' | 'keyUp', m: Mods & { isAutoRepeat?: boolean } = {}): void =>
    mod.handleBeforeInput({
      type,
      code,
      control: !!m.ctrl,
      alt: !!m.alt,
      shift: !!m.shift,
      isAutoRepeat: !!m.isAutoRepeat,
    } as unknown as Input);

  const taken = (): string[] => sent.splice(0, sent.length);

  return { set, hookDown, hookUp, input, taken };
}

beforeEach(() => {
  vi.useFakeTimers();
  env.hook.length = 0;
  env.up.clear();
  env.reads = 0;
});

afterEach(() => vi.useRealTimers());

describe('the binding list', () => {
  it('answers any id it is given, on whichever accelerator carries it', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'F5'), bind('position:3', 'F6'), bind('group:party', 'A')]);

    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F6);
    hookDown(KEYCODE.A);
    expect(taken()).toEqual(['muteKey:press', 'position:3:press', 'group:party:press']);
  });

  // A full replace rather than per-binding updates, so a renderer reload
  // re-registers everything and a cleared binding cannot survive in here.
  it('takes the replacement as the whole truth', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'F5'), bind('position:0', 'F6')]);
    set([bind('position:0', 'F6')]);

    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([]);
    hookDown(KEYCODE.F6);
    expect(taken()).toEqual(['position:0:press']);

    set([]);
    hookDown(KEYCODE.F6);
    expect(taken()).toEqual([]);
  });

  // Nothing enforces this: an empty accelerator resolves to no keycode and a
  // falsy input code, so it can match neither path.
  it('leaves a binding carrying no key inert', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', ''), bind('deafenKey', 'F5')]);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['deafenKey:press']);
  });

  it('starts the native hook once something global is bound, and stops it when nothing is', async () => {
    const { set } = await setup();
    expect(env.hook).toEqual([]);

    set([bind('muteKey', 'F5')]);
    expect(env.hook).toEqual(['start']);

    set([bind('muteKey', 'F5'), bind('deafenKey', 'F6')]);
    expect(env.hook).toEqual(['start']);

    set([]);
    expect(env.hook).toEqual(['start', 'stop']);
  });

  it('answers only the focused path when a binding is not global', async () => {
    const { set, hookDown, input, taken } = await setup();
    set([bind('position:0', 'F5', false)]);
    expect(env.hook).toEqual([]);

    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([]);
    input('F5', 'keyDown');
    expect(taken()).toEqual(['position:0:press']);
  });
});

// The renderer cannot see the hook, so this answer is the only way the user learns global keys are off.
describe('the global hook', () => {
  it('answers true only while a global binding has no hook, and retries on the next push', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    env.hookFails = true;
    try {
      const { set } = await setup();
      expect(set([bind('muteKey', 'F5', false)])).toBe(false);
      expect(set([bind('muteKey', 'F5')])).toBe(true);

      env.hookFails = false;
      expect(set([bind('muteKey', 'F5')])).toBe(false);
      expect(env.hook).toEqual(['start']);
    } finally {
      env.hookFails = false;
      quiet.mockRestore();
    }
  });
});

describe('edges', () => {
  it('reports a press and then a release, leaving what they mean to the renderer', async () => {
    const { set, hookDown, hookUp, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:press']);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:release']);
  });

  it('swallows OS key-repeat until the key is released', async () => {
    const { set, hookDown, hookUp, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:press']);
    hookUp(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:release', 'pushToTalkKey:press']);
  });

  it('ignores a release for a key that was never pressed', async () => {
    const { set, hookUp, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual([]);
  });

  // A global binding registers on BOTH paths, so one physical press reaches this
  // module twice while the window has focus. The held flag is what makes that one
  // edge; without it every focused press of a global key fires the action twice.
  it('fires once when both dispatch paths see the same press', async () => {
    const { set, hookDown, hookUp, input, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);

    hookDown(KEYCODE.F5);
    input('F5', 'keyDown');
    expect(taken()).toEqual(['pushToTalkKey:press']);

    input('F5', 'keyUp');
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:release']);
  });

  // The held flag covers an ordinary repeat, so this guard is only load-bearing
  // for the one case that clears it mid-hold: re-pushing the list while the key
  // is physically down. The next OS repeat must not read as a fresh press.
  it('ignores an auto-repeat arriving after the list was re-pushed mid-hold', async () => {
    const { set, input, taken } = await setup();
    set([bind('muteKey', 'F5')]);
    input('F5', 'keyDown');
    expect(taken()).toEqual(['muteKey:press']);

    set([bind('muteKey', 'F5')]);
    input('F5', 'keyDown', { isAutoRepeat: true });
    expect(taken()).toEqual([]);
  });

  it('sends the release of a key held across a re-push', async () => {
    const { set, hookDown, hookUp, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    taken();

    set([bind('pushToTalkKey', 'F5')]);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual(['pushToTalkKey:release']);
  });

  it('swallows a hook-path key-repeat after a re-push', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'F5')]);
    hookDown(KEYCODE.F5);
    taken();

    set([bind('muteKey', 'F5')]);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([]);
  });
});

describe('a release Windows withholds', () => {
  it('releases a held key once it reads up on two polls in a row, and only once', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    taken();
    vi.advanceTimersByTime(1000);
    expect(taken()).toEqual([]);

    env.up.add(KEYCODE.F5);
    vi.advanceTimersByTime(100);
    expect(taken()).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(taken()).toEqual(['pushToTalkKey:release']);
    vi.advanceTimersByTime(500);
    expect(taken()).toEqual([]);
  });

  it('keeps a key that reads up only once', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    taken();
    vi.advanceTimersByTime(100);

    env.up.add(KEYCODE.F5);
    vi.advanceTimersByTime(100);
    env.up.clear();
    vi.advanceTimersByTime(1000);
    expect(taken()).toEqual([]);
  });

  it('polls only while a key is held', async () => {
    const { set, hookDown, hookUp } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    vi.advanceTimersByTime(1000);
    expect(env.reads).toBe(0);

    hookDown(KEYCODE.F5);
    hookUp(KEYCODE.F5);
    vi.advanceTimersByTime(1000);
    expect(env.reads).toBe(0);
  });

  it('keeps polling a key held across a re-push', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    hookDown(KEYCODE.F5);
    taken();
    vi.advanceTimersByTime(100);

    set([bind('pushToTalkKey', 'F5')]);
    env.up.add(KEYCODE.F5);
    vi.advanceTimersByTime(200);
    expect(taken()).toEqual(['pushToTalkKey:release']);
  });

  // Another app's hook that swallows the key after ours leaves the OS key state up for the whole hold.
  it('never releases a key that has not once read down', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('pushToTalkKey', 'F5')]);
    env.up.add(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    taken();

    vi.advanceTimersByTime(1000);
    expect(env.reads).toBeGreaterThan(0);
    expect(taken()).toEqual([]);
  });
});

describe('modifiers', () => {
  it('lets a bare binding fire whatever is held down', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'A')]);
    hookDown(KEYCODE.A, { shift: true, ctrl: true });
    expect(taken()).toEqual(['muteKey:press']);
  });

  it('requires a modified binding to match exactly', async () => {
    const { set, hookDown, hookUp, taken } = await setup();
    set([bind('muteKey', 'Alt+A')]);
    hookDown(KEYCODE.A);
    expect(taken()).toEqual([]);
    hookDown(KEYCODE.A, { alt: true, ctrl: true });
    expect(taken()).toEqual([]);
    hookUp(KEYCODE.A);
    hookDown(KEYCODE.A, { alt: true });
    expect(taken()).toEqual(['muteKey:press']);
  });

  it('suppresses a bare binding when a modified one on the same key matches', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'A'), bind('cameraKey', 'Shift+A')]);
    hookDown(KEYCODE.A, { shift: true });
    expect(taken()).toEqual(['cameraKey:press']);
    hookDown(KEYCODE.B);
    expect(taken()).toEqual([]);
  });

  it('fires every binding sharing one key, which two of them may deliberately do', async () => {
    const { set, hookDown, taken } = await setup();
    set([bind('muteKey', 'F5'), bind('cameraKey', 'F5')]);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['muteKey:press', 'cameraKey:press']);
  });

  // Releasing Shift before the base key is ordinary, and an up-edge that still
  // demanded it would never match: leaving a hold binding latched with the mic
  // open. Safe because a release only fires for a binding actually held.
  it('takes a release on the base key alone, on both paths', async () => {
    const { set, hookDown, hookUp, input, taken } = await setup();
    set([bind('pushToTalkKey', 'Shift+A')]);
    hookDown(KEYCODE.A, { shift: true });
    expect(taken()).toEqual(['pushToTalkKey:press']);
    hookUp(KEYCODE.A);
    expect(taken()).toEqual(['pushToTalkKey:release']);

    input('KeyA', 'keyDown', { shift: true });
    expect(taken()).toEqual(['pushToTalkKey:press']);
    input('KeyA', 'keyUp');
    expect(taken()).toEqual(['pushToTalkKey:release']);
  });
});
