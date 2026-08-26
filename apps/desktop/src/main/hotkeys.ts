import { ipcMain } from 'electron';
import type { BrowserWindow, Input } from 'electron';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from '@chickadee/shared';
import {
  acceleratorToInputCode,
  acceleratorToKeyCode,
  hotkeyKeyDown,
  hotkeyKeyUp,
  parseAccelerator,
  selectMatchingHotkeys,
} from './hotkeyLogic';
import type { HotkeyModifiers } from './hotkeyLogic';

interface HotkeyState extends HotkeyModifiers {
  keyCode: number | null;
  inputCode: string | null;
  mode: 'hold' | 'toggle';
  isHeld: boolean;
  onStart?: string;
  onToggle: string;
  onStop?: string;
  /**
   * Extra argument sent with `onToggle`. Only the soundboard position slots
   * use it (they all share one channel and identify themselves by index);
   * the eight fixed actions leave it undefined, which is harmless because
   * their preload wrappers use the argument-ignoring `subscription()`.
   * Deliberately NOT on hotkeyLogic's HotkeyEdgeState — the pure edge
   * decisions have no business knowing about payloads.
   */
  payload?: string;
}

/** Every entry starts unbound; `applyAccelerator` fills these in from an accelerator string. */
const UNBOUND: Pick<HotkeyState, 'keyCode' | 'inputCode' | 'ctrl' | 'alt' | 'shift'> = {
  keyCode: null,
  inputCode: null,
  ctrl: false,
  alt: false,
  shift: false,
};

/** One slot per trigger position. Derived from the same cap the renderer's SOUNDBOARD_POSITION_COUNT is, so the two can't drift. */
const SOUNDBOARD_SLOT_COUNT = MAX_ACTIVE_SOUNDBOARD_CLIPS;
const SOUNDBOARD_SLOT_CHANNEL = 'chickadee:soundboard-slot';

const hotkeys: Record<string, HotkeyState> = {
  ptt: { ...UNBOUND, mode: 'hold', isHeld: false, onStart: 'chickadee:ptt-start', onToggle: 'chickadee:ptt-toggle', onStop: 'chickadee:ptt-stop' },
  mute: { ...UNBOUND, mode: 'toggle', isHeld: false, onStart: 'chickadee:mute-start', onToggle: 'chickadee:mute-toggle', onStop: 'chickadee:mute-stop' },
  deafen: { ...UNBOUND, mode: 'toggle', isHeld: false, onStart: 'chickadee:deafen-start', onToggle: 'chickadee:deafen-toggle', onStop: 'chickadee:deafen-stop' },
  camera: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:camera-toggle' },
  screenShare: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:screen-share-toggle' },
  chatPanel: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:chat-panel-toggle' },
  soundboardPanel: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:soundboard-panel-toggle' },
  ttsToggle: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:tts-toggle' },
  ttsStop: { ...UNBOUND, mode: 'toggle', isHeld: false, onToggle: 'chickadee:tts-stop' },
  // Soundboard position slots. Declared STATICALLY rather than added and
  // removed as the user binds them: both dispatch loops already skip
  // null-keyed entries and updateUiohookState() only counts non-null ones,
  // so an unbound slot is completely inert — and static entries make a
  // stale registration impossible by construction.
  ...Object.fromEntries(
    Array.from({ length: SOUNDBOARD_SLOT_COUNT }, (_, i) => [
      `soundboard${i}`,
      { ...UNBOUND, mode: 'toggle' as const, isHeld: false, onToggle: SOUNDBOARD_SLOT_CHANNEL },
    ]),
  ),
};

let uiohookRunning = false;
let mainWindow: BrowserWindow | null = null;

export function setHotkeyMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

/**
 * Bind (or clear) one entry from an accelerator string such as `Shift+F1`.
 *
 * `global: false` fills in the inputCode but leaves keyCode null, so only the
 * focused before-input path can match — that is the whole implementation of the
 * soundboard's focused-only setting.
 */
function applyAccelerator(hk: HotkeyState, accel: string | null, global = true): void {
  if (!accel) {
    Object.assign(hk, UNBOUND);
    return;
  }
  const parsed = parseAccelerator(accel);
  hk.keyCode = global
    ? acceleratorToKeyCode(parsed.key, UiohookKey as unknown as Record<string, number | undefined>)
    : null;
  hk.inputCode = acceleratorToInputCode(parsed.key);
  hk.ctrl = parsed.ctrl;
  hk.alt = parsed.alt;
  hk.shift = parsed.shift;
}

function updateUiohookState(): void {
  const needsUiohook = Object.values(hotkeys).some((hk) => hk.keyCode !== null);
  if (needsUiohook && !uiohookRunning) {
    try {
      uIOhook.start();
      uiohookRunning = true;
    } catch (err) {
      console.error('failed to start uIOhook', err);
    }
  } else if (!needsUiohook && uiohookRunning) {
    try {
      uIOhook.stop();
      uiohookRunning = false;
    } catch (err) {
      console.error('failed to stop uIOhook', err);
    }
  }
}

export function registerPushToTalk(): void {
  // Listeners are registered once.
  uIOhook.on('keydown', (e) => {
    const pressed: HotkeyModifiers = { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
    const candidates = Object.values(hotkeys).filter((hk) => hk.keyCode !== null && e.keycode === hk.keyCode);
    for (const hk of selectMatchingHotkeys(candidates, pressed)) {
      const { emit, isHeld } = hotkeyKeyDown(hk);
      hk.isHeld = isHeld; // suppress OS key-repeat
      if (emit) mainWindow?.webContents.send(emit, hk.payload);
    }
  });

  // Deliberately modifier-BLIND, unlike key-down. Releasing Shift before the
  // base key is completely normal, and an up-edge that required the modifier to
  // still be down would never match — leaving isHeld true forever, which latches
  // a hold-mode PTT with the mic open. Firing on the base key alone is safe
  // because hotkeyKeyUp already no-ops unless the entry is actually held.
  uIOhook.on('keyup', (e) => {
    for (const hk of Object.values(hotkeys)) {
      if (hk.keyCode !== null && e.keycode === hk.keyCode) {
        const { emit, isHeld } = hotkeyKeyUp(hk);
        hk.isHeld = isHeld;
        if (emit) mainWindow?.webContents.send(emit, hk.payload);
      }
    }
  });

  const registerHotkeyIpc = (channel: string, key: string, defaultMode: 'hold' | 'toggle') => {
    ipcMain.handle(
      channel,
      (_e, opts: { enabled: boolean; key: string; mode?: 'hold' | 'toggle' }) => {
        const hk = hotkeys[key];
        applyAccelerator(hk, opts.enabled ? opts.key : null);
        hk.mode = opts.mode ?? defaultMode;
        hk.isHeld = false;
        updateUiohookState();
        if (opts.enabled && hk.keyCode === null) {
          console.warn(`${key}: key not mapped to uiohook code:`, opts.key);
        }
      },
    );
  };

  registerHotkeyIpc('chickadee:set-ptt', 'ptt', 'hold');
  registerHotkeyIpc('chickadee:set-mute-keybind', 'mute', 'toggle');
  registerHotkeyIpc('chickadee:set-deafen-keybind', 'deafen', 'toggle');
  registerHotkeyIpc('chickadee:set-camera-keybind', 'camera', 'toggle');
  registerHotkeyIpc('chickadee:set-screen-share-keybind', 'screenShare', 'toggle');
  registerHotkeyIpc('chickadee:set-chat-panel-keybind', 'chatPanel', 'toggle');
  registerHotkeyIpc('chickadee:set-soundboard-panel-keybind', 'soundboardPanel', 'toggle');
  registerHotkeyIpc('chickadee:set-tts-toggle-keybind', 'ttsToggle', 'toggle');
  registerHotkeyIpc('chickadee:set-tts-stop-keybind', 'ttsStop', 'toggle');

  /**
   * Full-replace reconcile for the soundboard slots: clear all of them, then
   * apply whatever the renderer sent. Replace rather than per-slot updates so
   * a renderer reload or crash-restore re-pushes the whole set and main
   * self-heals; a per-slot channel would leave a cleared slot registered
   * forever if its update never arrived.
   */
  ipcMain.handle(
    'chickadee:set-soundboard-keybinds',
    (_e, opts: { global: boolean; bindings: { position: number; key: string }[] }) => {
      for (let i = 0; i < SOUNDBOARD_SLOT_COUNT; i += 1) {
        const hk = hotkeys[`soundboard${i}`];
        applyAccelerator(hk, null);
        hk.payload = undefined;
        hk.isHeld = false;
      }
      for (const binding of opts.bindings ?? []) {
        const hk = hotkeys[`soundboard${binding.position}`];
        if (!hk) continue; // a renderer newer than main, or a corrupt index
        applyAccelerator(hk, binding.key, opts.global);
        hk.payload = String(binding.position);
      }
      updateUiohookState();
    },
  );
}

export function handleBeforeInput(window: BrowserWindow, input: Input): void {
  const candidates = Object.values(hotkeys).filter((hk) => hk.inputCode && input.code === hk.inputCode);
  if (candidates.length === 0) return;

  if (input.type === 'keyDown') {
    if (input.isAutoRepeat) return;
    const pressed: HotkeyModifiers = { ctrl: input.control, alt: input.alt, shift: input.shift };
    for (const hk of selectMatchingHotkeys(candidates, pressed)) {
      const { emit, isHeld } = hotkeyKeyDown(hk);
      hk.isHeld = isHeld;
      if (emit) window.webContents.send(emit, hk.payload);
    }
  } else if (input.type === 'keyUp') {
    // Modifier-blind, for the same latch reason as the global key-up path.
    for (const hk of candidates) {
      const { emit, isHeld } = hotkeyKeyUp(hk);
      hk.isHeld = isHeld;
      if (emit) window.webContents.send(emit, hk.payload);
    }
  }
}

export function stopHotkeys(): void {
  if (uiohookRunning) {
    try { uIOhook.stop(); } catch { /* ignore */ }
    uiohookRunning = false;
  }
}
