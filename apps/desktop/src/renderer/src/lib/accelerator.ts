import type { KeyboardEvent } from 'react';

/**
 * Result of a keybind capture.
 *
 * `pending` (a lone modifier, or a key we don't support) deliberately keeps the
 * capture open — that is what makes "hold Shift, then press F1" work as one
 * gesture. `blocked` is a real combo we refuse, and carries a reason precisely
 * so it doesn't read as the control being broken.
 */
export type AcceleratorCapture =
  | { status: 'ok'; accelerator: string }
  | { status: 'pending' }
  | { status: 'blocked'; reason: string };

/**
 * The base key, derived from `e.code` (the PHYSICAL key) rather than `e.key`.
 *
 * Two reasons, both load-bearing. (1) `e.key` is modifier-folded: on a US layout
 * Shift+2 arrives as '@', which no single-key pattern matches, so Shift+digit
 * combos would be silently uncapturable. (2) `e.key` is layout-dependent while
 * both dispatch paths are physical (uiohook keycodes are scancode-derived and
 * `input.code` is `KeyboardEvent.code`), so reading `e.key` mis-bound every
 * non-US layout — an AZERTY 'A' produced accelerator 'A', which then matched the
 * physical Q key. The label can now disagree with the keycap on such layouts,
 * but the binding actually fires, which it previously did not.
 */
function baseKeyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  // Numpad keys pass straight through to both dispatch paths (UiohookKey.Numpad*
  // and input.code both use these exact names) and are physical, so they bind
  // correctly with NumLock in either state.
  if (/^Numpad[0-9]$/.test(code)) return code;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowRight') return 'Right';
  if (code === 'Space' || code === 'Tab' || code === 'Insert' || code === 'Delete') return code;
  if (code === 'Home' || code === 'End' || code === 'PageUp' || code === 'PageDown') return code;
  // CapsLock works as a bind (UiohookKey.CapsLock for the global hook; 'CapsLock'
  // matches input.code for the focused path). Caveat: pressing it still toggles
  // the OS Caps-Lock state — we can't suppress that — so it's best used in
  // toggle mode.
  if (code === 'CapsLock') return 'CapsLock';
  return null;
}

/**
 * Combos the OS claims before we could ever act on them, or that would do
 * something destructive as they fire.
 *
 * This matters more than it looks: the global hook only LISTENS, it never
 * consumes a key, so binding Alt+F4 doesn't stop Alt+F4 closing the app — it
 * just adds an action that runs on the way out. Ctrl+Alt+Delete is absent
 * because Windows intercepts it below any user-space hook, so it can never
 * reach this function in the first place. Reasons are terse because they
 * render inside the capture button itself.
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
 * always produces one stable string — bindings are compared and deduped as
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
