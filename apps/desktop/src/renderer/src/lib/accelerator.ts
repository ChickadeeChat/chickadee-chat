import type { KeyboardEvent } from 'react';

/**
 * `pending` (a lone modifier, or an unsupported key) deliberately keeps the
 * capture OPEN: that is what makes "hold Shift, then press F1" one gesture.
 * `blocked` carries a reason precisely so a refusal doesn't read as a broken
 * control.
 */
export type AcceleratorCapture =
  | { status: 'ok'; accelerator: string }
  | { status: 'pending' }
  | { status: 'blocked'; reason: string };

/**
 * From `e.code` (the PHYSICAL key), never `e.key`, for two load-bearing reasons.
 * (1) `e.key` is modifier-folded: Shift+2 arrives as '@', so Shift+digit was
 * silently uncapturable. (2) `e.key` is layout-dependent while BOTH dispatch
 * paths are physical, so an AZERTY 'A' produced accelerator 'A' and then matched
 * the physical Q key. The label can now disagree with the keycap on such
 * layouts, but the binding actually fires.
 */
function baseKeyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  // Numpad keys pass straight through to both dispatch paths (input.code uses
  // these exact names, and the hook table in hotkeyLogic.ts has an entry for each) and are physical, so they bind
  // correctly with NumLock in either state.
  if (/^Numpad[0-9]$/.test(code)) return code;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowRight') return 'Right';
  if (code === 'Space' || code === 'Tab' || code === 'Insert' || code === 'Delete') return code;
  if (code === 'Home' || code === 'End' || code === 'PageUp' || code === 'PageDown') return code;
  // CapsLock works as a bind (the global hook table has CapsLock; 'CapsLock'
  // matches input.code for the focused path). Caveat: pressing it still toggles
  // the OS Caps-Lock state (we can't suppress that), so it's best used in
  // toggle mode.
  if (code === 'CapsLock') return 'CapsLock';
  return null;
}

/**
 * The global hook only LISTENS and never consumes a key, so binding Alt+F4
 * wouldn't stop it closing the app: it would just add an action on the way out.
 * Ctrl+Alt+Delete is absent because Windows intercepts it below any user-space
 * hook. Reasons are terse because they render inside the capture button.
 */
function blockedReason(accelerator: string, meta: boolean): string | null {
  if (meta) return 'Windows key is reserved';
  if (accelerator === 'Alt+F4') return 'Alt+F4 is reserved';
  if (accelerator === 'Alt+Tab') return 'Alt+Tab is reserved';
  if (accelerator === 'Alt+Space') return 'Alt+Space is reserved';
  return null;
}

/**
 * Convert a React keydown into an Electron-style accelerator, e.g. `Shift+F1`.
 *
 * Modifier order is fixed (Ctrl, then Alt, then Shift) so one physical combo
 * always produces one stable string: bindings are compared and deduped as
 * plain strings, so two spellings of the same combo would read as two keys.
 */
export function toAccelerator(e: KeyboardEvent): AcceleratorCapture {
  const base = baseKeyFromCode(e.code);
  // A lone modifier lands here (its code is ShiftLeft/ControlLeft/AltLeft/...),
  // which is exactly why holding one doesn't commit a binding.
  if (!base) return { status: 'pending' };

  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(base);
  const accelerator = parts.join('+');

  const reason = blockedReason(accelerator, e.metaKey);
  return reason ? { status: 'blocked', reason } : { status: 'ok', accelerator };
}
