import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import type { KeyBinding } from '../ipc/channels';
import type { Input } from 'electron';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import {
  acceleratorToInputCode,
  acceleratorToKeyCode,
  parseAccelerator,
  selectMatchingHotkeys,
} from './hotkeyLogic';
import type { HotkeyModifiers } from './hotkeyLogic';

interface Binding extends HotkeyModifiers {
  id: string;
  keyCode: number | null;
  inputCode: string | null;
  /**
   * Two jobs, both load-bearing: it swallows OS key-repeat, and it makes ONE
   * edge of the press both dispatch paths see while the window has focus.
   */
  isHeld: boolean;
}

/**
 * Replaced whole on every push, so a renderer reload re-registers everything and
 * a binding the user cleared cannot survive here. A key still bound keeps its
 * isHeld, or its release mid-hold would be swallowed and latch a hold-mode PTT.
 */
let bindings: Binding[] = [];
let uiohookRunning = false;

/** `global: false` fills inputCode but leaves keyCode null: the whole implementation of the focused-only setting. */
function toBinding({ id, key, global }: KeyBinding): Binding {
  const parsed = parseAccelerator(key);
  const keyCode = global
    ? acceleratorToKeyCode(parsed.key, UiohookKey as unknown as Record<string, number | undefined>)
    : null;
  if (global && keyCode === null) console.warn(`${id}: key not mapped to uiohook code:`, key);
  return { id, keyCode, inputCode: acceleratorToInputCode(parsed.key), ctrl: parsed.ctrl, alt: parsed.alt, shift: parsed.shift, isHeld: false };
}

function updateUiohookState(): void {
  const needsUiohook = bindings.some((b) => b.keyCode !== null);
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

/** Every matching binding fires: two of them may deliberately share a key. */
function pressMatching(candidates: Binding[], pressed: HotkeyModifiers): void {
  for (const b of selectMatchingHotkeys(candidates, pressed)) {
    if (b.isHeld) continue;
    b.isHeld = true;
    pushToRenderer('chickadee:keybind-edge', { id: b.id, edge: 'press' });
  }
}

/**
 * Deliberately modifier-BLIND, unlike the press. Releasing Shift before the base
 * key is completely normal, and an up-edge that required the modifier to still
 * be down would never match: leaving isHeld true forever, which latches a
 * hold-mode PTT with the mic open. Firing on the base key alone is safe because
 * a binding that was never held emits nothing.
 */
function releaseMatching(candidates: Binding[]): void {
  for (const b of candidates) {
    if (!b.isHeld) continue;
    b.isHeld = false;
    pushToRenderer('chickadee:keybind-edge', { id: b.id, edge: 'release' });
  }
}

export function registerHotkeys(): void {
  const byKeyCode = (keycode: number): Binding[] => bindings.filter((b) => b.keyCode !== null && b.keyCode === keycode);

  // Listeners are registered once.
  uIOhook.on('keydown', (e) => {
    pressMatching(byKeyCode(e.keycode), { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
  });
  uIOhook.on('keyup', (e) => releaseMatching(byKeyCode(e.keycode)));

  handleInvoke('chickadee:set-keybinds', (_e, list) => {
    const held = new Set(bindings.filter((b) => b.isHeld).map((b) => `${b.id}\n${b.keyCode}\n${b.inputCode}`));
    bindings = (list ?? []).map(toBinding);
    for (const b of bindings) b.isHeld = held.has(`${b.id}\n${b.keyCode}\n${b.inputCode}`);
    updateUiohookState();
  });
}

export function handleBeforeInput(input: Input): void {
  const candidates = bindings.filter((b) => b.inputCode && input.code === b.inputCode);
  if (candidates.length === 0) return;

  if (input.type === 'keyDown') {
    // Only reachable for a key bound while already held; isHeld swallows every other repeat.
    if (input.isAutoRepeat) return;
    pressMatching(candidates, { ctrl: input.control, alt: input.alt, shift: input.shift });
  } else if (input.type === 'keyUp') {
    releaseMatching(candidates);
  }
}

export function stopHotkeys(): void {
  if (uiohookRunning) {
    try { uIOhook.stop(); } catch { /* ignore */ }
    uiohookRunning = false;
  }
}
