import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, Input } from 'electron';
import { MAX_SOUNDBOARD_GROUPS_TOTAL } from '@chickadee/shared';

/**
 * The hotkey glue, end to end, with uiohook and the IPC registration faked.
 * hotkeyLogic.test.ts proves each rule in isolation; this proves what the two
 * dispatch paths do with them — which channel is sent, with what payload, and
 * what the two paths do to EACH OTHER, which is where a bug here would live.
 *
 * `electron` needs no mock: hotkeys.ts imports only its types.
 */

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (e: unknown) => void>(),
  /** 'start' / 'stop' on the native hook, in order. */
  hook: [] as string[],
}));

vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    env.handlers.set(channel, handler);
  },
}));

/** Only the keys these tests bind; `acceleratorToKeyCode` reads it like the real map. */
const KEYCODE = { F5: 63, F6: 64, F7: 65, A: 30, B: 48 };

vi.mock('uiohook-napi', () => ({
  uIOhook: {
    on: (event: string, fn: (e: unknown) => void) => env.listeners.set(event, fn),
    start: () => env.hook.push('start'),
    stop: () => env.hook.push('stop'),
  },
  UiohookKey: { F5: 63, F6: 64, F7: 65, A: 30, B: 48 },
}));

interface Mods {
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

async function setup() {
  env.handlers.clear();
  env.listeners.clear();
  env.hook.length = 0;
  vi.resetModules();
  const mod = await import('./hotkeys');

  const sent: string[] = [];
  const win = {
    webContents: { send: (channel: string, payload?: string) => sent.push(payload === undefined ? channel : `${channel}:${payload}`) },
  } as unknown as BrowserWindow;
  mod.setHotkeyMainWindow(win);
  mod.registerPushToTalk();

  const call = (channel: string, opts: unknown): void => {
    env.handlers.get(channel)?.(null, opts);
  };
  /** The system-wide path. */
  const hookDown = (keycode: number, m: Mods = {}): void =>
    env.listeners.get('keydown')?.({ keycode, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift });
  const hookUp = (keycode: number, m: Mods = {}): void =>
    env.listeners.get('keyup')?.({ keycode, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift });
  /** The focused path, which Electron drives instead while the window has focus. */
  const input = (code: string, type: 'keyDown' | 'keyUp', m: Mods & { isAutoRepeat?: boolean } = {}): void =>
    mod.handleBeforeInput(win, {
      type,
      code,
      control: !!m.ctrl,
      alt: !!m.alt,
      shift: !!m.shift,
      isAutoRepeat: !!m.isAutoRepeat,
    } as unknown as Input);

  const taken = (): string[] => sent.splice(0, sent.length);

  return { call, hookDown, hookUp, input, taken, stopHotkeys: mod.stopHotkeys };
}

/** The 11 single-action channels, each with the mode main defaults it to. */
const ACTIONS: [channel: string, emits: string][] = [
  ['chickadee:set-ptt', 'chickadee:ptt'],
  ['chickadee:set-mute-keybind', 'chickadee:mute'],
  ['chickadee:set-deafen-keybind', 'chickadee:deafen'],
  ['chickadee:set-camera-keybind', 'chickadee:camera-toggle'],
  ['chickadee:set-screen-share-keybind', 'chickadee:screen-share-toggle'],
  ['chickadee:set-chat-panel-keybind', 'chickadee:chat-panel-toggle'],
  ['chickadee:set-soundboard-panel-keybind', 'chickadee:soundboard-panel-toggle'],
  ['chickadee:set-tts-toggle-keybind', 'chickadee:tts-toggle'],
  ['chickadee:set-tts-stop-keybind', 'chickadee:tts-stop'],
  ['chickadee:set-leave-room-keybind', 'chickadee:leave-room-toggle'],
  ['chickadee:set-compact-mode-keybind', 'chickadee:compact-mode-toggle'],
];

beforeEach(() => {
  env.hook.length = 0;
});

describe('binding a key', () => {
  it('registers every action channel, and unbinds when it is switched off', async () => {
    for (const [channel] of ACTIONS) {
      const { call, hookDown, taken } = await setup();
      call(channel, { enabled: true, key: 'F5', mode: 'toggle' });
      hookDown(KEYCODE.F5);
      expect(taken(), channel).toHaveLength(1);

      call(channel, { enabled: false, key: '', mode: 'toggle' });
      hookDown(KEYCODE.F5);
      expect(taken(), channel).toEqual([]);
    }
  });

  it('starts the native hook once something is bound, and stops it when nothing is', async () => {
    const { call } = await setup();
    expect(env.hook).toEqual([]);

    call('chickadee:set-mute-keybind', { enabled: true, key: 'F5', mode: 'toggle' });
    expect(env.hook).toEqual(['start']);

    call('chickadee:set-deafen-keybind', { enabled: true, key: 'F6', mode: 'toggle' });
    expect(env.hook).toEqual(['start']);

    call('chickadee:set-mute-keybind', { enabled: false, key: '', mode: 'toggle' });
    expect(env.hook).toEqual(['start']);

    call('chickadee:set-deafen-keybind', { enabled: false, key: '', mode: 'toggle' });
    expect(env.hook).toEqual(['start', 'stop']);
  });
});

describe('edges', () => {
  it('emits start then stop in hold mode, and toggle with nothing on release in toggle mode', async () => {
    const { call, hookDown, hookUp, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'hold' });
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-start']);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-stop']);

    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'toggle' });
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-toggle']);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual([]);
  });

  it('swallows OS key-repeat until the key is released', async () => {
    const { call, hookDown, hookUp, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'hold' });
    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-start']);
    hookUp(KEYCODE.F5);
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-stop', 'chickadee:ptt-start']);
  });

  it('ignores a release for a key that was never pressed', async () => {
    const { call, hookUp, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'hold' });
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual([]);
  });

  // A global binding registers on BOTH paths, so one physical press reaches this
  // module twice while the window has focus. The held flag is what makes that one
  // edge; without it every focused press of a global key fires the action twice.
  it('fires once when both dispatch paths see the same press', async () => {
    const { call, hookDown, hookUp, input, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'hold' });

    hookDown(KEYCODE.F5);
    input('F5', 'keyDown');
    expect(taken()).toEqual(['chickadee:ptt-start']);

    input('F5', 'keyUp');
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual(['chickadee:ptt-stop']);
  });

  it('ignores an auto-repeat on the focused path without clearing the held flag', async () => {
    const { call, input, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'F5', mode: 'hold' });
    input('F5', 'keyDown');
    expect(taken()).toEqual(['chickadee:ptt-start']);
    input('F5', 'keyDown', { isAutoRepeat: true });
    expect(taken()).toEqual([]);
    input('F5', 'keyUp');
    expect(taken()).toEqual(['chickadee:ptt-stop']);
  });

  // The held flag covers an ordinary repeat, so this guard is only load-bearing
  // for the one case that clears it mid-hold: re-binding the key while it is
  // physically down. The next OS repeat must not read as a fresh press.
  it('ignores an auto-repeat arriving after the key was re-bound mid-hold', async () => {
    const { call, input, taken } = await setup();
    call('chickadee:set-mute-keybind', { enabled: true, key: 'F5', mode: 'toggle' });
    input('F5', 'keyDown');
    expect(taken()).toEqual(['chickadee:mute-toggle']);

    call('chickadee:set-mute-keybind', { enabled: true, key: 'F5', mode: 'toggle' });
    input('F5', 'keyDown', { isAutoRepeat: true });
    expect(taken()).toEqual([]);
  });
});

describe('modifiers', () => {
  it('lets a bare binding fire whatever is held down', async () => {
    const { call, hookDown, taken } = await setup();
    call('chickadee:set-mute-keybind', { enabled: true, key: 'A', mode: 'toggle' });
    hookDown(KEYCODE.A, { shift: true, ctrl: true });
    expect(taken()).toEqual(['chickadee:mute-toggle']);
  });

  it('requires a modified binding to match exactly', async () => {
    const { call, hookDown, hookUp, taken } = await setup();
    call('chickadee:set-mute-keybind', { enabled: true, key: 'Alt+A', mode: 'toggle' });
    hookDown(KEYCODE.A);
    expect(taken()).toEqual([]);
    hookDown(KEYCODE.A, { alt: true, ctrl: true });
    expect(taken()).toEqual([]);
    hookUp(KEYCODE.A);
    hookDown(KEYCODE.A, { alt: true });
    expect(taken()).toEqual(['chickadee:mute-toggle']);
  });

  it('suppresses a bare binding when a modified one on the same key matches', async () => {
    const { call, hookDown, taken } = await setup();
    call('chickadee:set-mute-keybind', { enabled: true, key: 'A', mode: 'toggle' });
    call('chickadee:set-camera-keybind', { enabled: true, key: 'Shift+A', mode: 'toggle' });
    hookDown(KEYCODE.A, { shift: true });
    expect(taken()).toEqual(['chickadee:camera-toggle']);
    hookDown(KEYCODE.B);
    expect(taken()).toEqual([]);
  });

  it('fires every action sharing one key, which two bindings may deliberately do', async () => {
    const { call, hookDown, taken } = await setup();
    call('chickadee:set-mute-keybind', { enabled: true, key: 'F5', mode: 'toggle' });
    call('chickadee:set-camera-keybind', { enabled: true, key: 'F5', mode: 'toggle' });
    hookDown(KEYCODE.F5);
    expect(taken().sort()).toEqual(['chickadee:camera-toggle', 'chickadee:mute-toggle']);
  });

  // Releasing Shift before the base key is ordinary, and an up-edge that still
  // demanded it would never match — leaving a hold binding latched with the mic
  // open. Safe because a release only emits for an entry actually held.
  it('takes a release on the base key alone, on both paths', async () => {
    const { call, hookDown, hookUp, input, taken } = await setup();
    call('chickadee:set-ptt', { enabled: true, key: 'Shift+A', mode: 'hold' });
    hookDown(KEYCODE.A, { shift: true });
    expect(taken()).toEqual(['chickadee:ptt-start']);
    hookUp(KEYCODE.A);
    expect(taken()).toEqual(['chickadee:ptt-stop']);

    input('KeyA', 'keyDown', { shift: true });
    expect(taken()).toEqual(['chickadee:ptt-start']);
    input('KeyA', 'keyUp');
    expect(taken()).toEqual(['chickadee:ptt-stop']);
  });
});

describe('the soundboard lists', () => {
  const SLOT = 'chickadee:soundboard-slot';
  const GROUP = 'chickadee:soundboard-group';

  it('carries each binding position as the payload', async () => {
    const { call, hookDown, taken } = await setup();
    call('chickadee:set-soundboard-keybinds', {
      global: true,
      bindings: [{ position: 0, key: 'F5' }, { position: 3, key: 'F6' }],
    });
    hookDown(KEYCODE.F5);
    hookDown(KEYCODE.F6);
    expect(taken()).toEqual([`${SLOT}:0`, `${SLOT}:3`]);
  });

  it('clears the slots a replacement no longer names', async () => {
    const { call, hookDown, taken } = await setup();
    call('chickadee:set-soundboard-keybinds', {
      global: true,
      bindings: [{ position: 0, key: 'F5' }, { position: 3, key: 'F6' }],
    });
    call('chickadee:set-soundboard-keybinds', { global: true, bindings: [{ position: 3, key: 'F6' }] });
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([]);
    hookDown(KEYCODE.F6);
    expect(taken()).toEqual([`${SLOT}:3`]);
  });

  it('answers only the focused path when the bindings are not global', async () => {
    const { call, hookDown, input, taken } = await setup();
    call('chickadee:set-soundboard-keybinds', { global: false, bindings: [{ position: 0, key: 'F5' }] });
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([]);
    input('F5', 'keyDown');
    expect(taken()).toEqual([`${SLOT}:0`]);
  });

  it('carries a group id as the payload, and stops at the cap', async () => {
    const { call, input, taken } = await setup();
    // Non-global so the focused path can key off F1..F17 without a uiohook map.
    const bindings = Array.from({ length: MAX_SOUNDBOARD_GROUPS_TOTAL + 1 }, (_, i) => ({
      id: `g${i}`,
      key: `F${i + 1}`,
    }));
    call('chickadee:set-soundboard-group-keybinds', { global: false, bindings });

    input('F1', 'keyDown');
    expect(taken()).toEqual([`${GROUP}:g0`]);
    input(`F${MAX_SOUNDBOARD_GROUPS_TOTAL}`, 'keyDown');
    expect(taken()).toEqual([`${GROUP}:g${MAX_SOUNDBOARD_GROUPS_TOTAL - 1}`]);
    input(`F${MAX_SOUNDBOARD_GROUPS_TOTAL + 1}`, 'keyDown');
    expect(taken()).toEqual([]);
  });

  it('never emits on a position release, since a position is toggle-only', async () => {
    const { call, hookDown, hookUp, taken } = await setup();
    call('chickadee:set-soundboard-keybinds', { global: true, bindings: [{ position: 0, key: 'F5' }] });
    hookDown(KEYCODE.F5);
    expect(taken()).toEqual([`${SLOT}:0`]);
    hookUp(KEYCODE.F5);
    expect(taken()).toEqual([]);
  });
});
