import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import type { KeyBinding } from '../ipc/channels';
import type { Input } from 'electron';
import { isKeyDown, start, stop } from '@chickadee/win-keyhook';
import type { KeyEdge } from '@chickadee/win-keyhook';
import {
  acceleratorToInputCode,
  acceleratorToScanCode,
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
  /**
   * The virtual key the OS reported for this key's press, null until the hook has seen one. It comes from the
   * hook, not a table: a table maps the key wrongly under another layout or NumLock, and a key that reads up
   * while held re-presses on the next repeat, which flips a toggle binding.
   */
  vk: number | null;
  /**
   * Polls in a row that read the key up; null until one reads it down, because a key another app's hook swallows
   * after ours never reads down, and releasing it would re-press it on every OS repeat.
   */
  upReads: number | null;
}

/**
 * Replaced whole on every push, so a renderer reload re-registers everything and
 * a binding the user cleared cannot survive here. A key still bound keeps its
 * isHeld, or its release mid-hold would be swallowed and latch a hold-mode PTT.
 */
let bindings: Binding[] = [];
let hookRunning = false;

/** `global: false` fills inputCode but leaves keyCode null: the whole implementation of the focused-only setting. */
function toBinding({ id, key, global }: KeyBinding): Binding {
  const parsed = parseAccelerator(key);
  const keyCode = global ? acceleratorToScanCode(parsed.key) : null;
  if (global && keyCode === null) console.warn(`${id}: key not mapped to a scan code:`, key);
  return { id, keyCode, inputCode: acceleratorToInputCode(parsed.key), ctrl: parsed.ctrl, alt: parsed.alt, shift: parsed.shift, isHeld: false, vk: null, upReads: null };
}

const byKeyCode = (keycode: number): Binding[] => bindings.filter((b) => b.keyCode !== null && b.keyCode === keycode);

function onKey(e: KeyEdge): void {
  if (e.down) {
    const candidates = byKeyCode(e.code);
    for (const b of candidates) b.vk = e.vk;
    pressMatching(candidates, e);
  } else releaseMatching(byKeyCode(e.code));
}

const POLL_MS = 100;
let poll: ReturnType<typeof setInterval> | null = null;

// Windows withholds the up edge when the secure desktop or an elevated window takes the keyboard, which would latch a hold-mode PTT open.
function syncPoll(): void {
  const any = bindings.some((b) => b.isHeld && b.vk !== null);
  if (any && !poll) poll = setInterval(checkHeld, POLL_MS);
  else if (!any && poll) {
    clearInterval(poll);
    poll = null;
  }
}

// Two up reads in a row: a VK that changes mid-hold reads up once before the next repeat reports the new one.
function checkHeld(): void {
  for (const b of bindings) {
    if (!b.isHeld || b.vk === null) continue;
    if (isKeyDown(b.vk)) b.upReads = 0;
    else if (b.upReads !== null && ++b.upReads >= 2) releaseMatching([b]);
  }
}

function updateHookState(): void {
  const needsHook = bindings.some((b) => b.keyCode !== null);
  if (needsHook && !hookRunning) {
    try {
      start(onKey);
      hookRunning = true;
    } catch (err) {
      console.error('failed to start keyboard hook', err);
    }
  } else if (!needsHook && hookRunning) {
    try {
      stop();
      hookRunning = false;
    } catch (err) {
      console.error('failed to stop keyboard hook', err);
    }
  }
}

/** Every matching binding fires: two of them may deliberately share a key. */
function pressMatching(candidates: Binding[], pressed: HotkeyModifiers): void {
  for (const b of selectMatchingHotkeys(candidates, pressed)) {
    if (b.isHeld) continue;
    b.isHeld = true;
    b.upReads = null;
    pushToRenderer('chickadee:keybind-edge', { id: b.id, edge: 'press' });
  }
  syncPoll();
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
  syncPoll();
}

export function registerHotkeys(): void {
  handleInvoke('chickadee:set-keybinds', (_e, list) => {
    const heldKey = (b: Binding): string => `${b.id}\n${b.keyCode}\n${b.inputCode}`;
    const held = new Map<string, Binding>(bindings.filter((b) => b.isHeld).map((b) => [heldKey(b), b]));
    bindings = (list ?? []).map(toBinding);
    for (const b of bindings) {
      const was = held.get(heldKey(b));
      if (!was) continue;
      b.isHeld = true;
      b.vk = was.vk;
      b.upReads = was.upReads;
    }
    syncPoll();
    updateHookState();
    return !hookRunning && bindings.some((b) => b.keyCode !== null);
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
  if (poll) {
    clearInterval(poll);
    poll = null;
  }
  if (hookRunning) {
    try { stop(); } catch { /* ignore */ }
    hookRunning = false;
  }
}
