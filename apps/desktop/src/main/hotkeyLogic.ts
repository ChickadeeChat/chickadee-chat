// Pure hotkey logic: accelerator→code mapping and the hold/toggle edge
// decisions shared by the global uiohook listeners AND the in-focus
// before-input-event path (so the two can't drift). No electron/uiohook
// imports — the native UiohookKey map is passed in — so this is unit-testable.

/** Map an Electron accelerator key to a uiohook keycode via the given keymap (UiohookKey). */
export function acceleratorToKeyCode(accel: string, keymap: Record<string, number | undefined>): number | null {
  const arrowMap: Record<string, string> = {
    Up: 'ArrowUp',
    Down: 'ArrowDown',
    Left: 'ArrowLeft',
    Right: 'ArrowRight',
  };
  const name = arrowMap[accel] ?? accel;
  return keymap[name] ?? null;
}

/** Map an Electron accelerator key to a Chromium KeyboardEvent.code (for before-input-event). */
export function acceleratorToInputCode(accel: string): string {
  if (/^[A-Z]$/.test(accel)) return `Key${accel}`;
  if (/^[0-9]$/.test(accel)) return `Digit${accel}`;
  if (accel === 'Up') return 'ArrowUp';
  if (accel === 'Down') return 'ArrowDown';
  if (accel === 'Left') return 'ArrowLeft';
  if (accel === 'Right') return 'ArrowRight';
  return accel; // F1-F24, Space, Tab, Insert, Delete, Home, End match as-is
}

export interface HotkeyEdgeState {
  mode: 'hold' | 'toggle';
  isHeld: boolean;
  onStart?: string;
  onToggle: string;
  onStop?: string;
}

export interface HotkeyEdgeResult {
  /** IPC channel to send, or null (already-held repeat / toggle-mode key-up). */
  emit: string | null;
  /** The next isHeld value (suppresses OS key-repeat until key-up). */
  isHeld: boolean;
}

/** Key-down edge: hold mode emits onStart, toggle mode emits onToggle; repeats are swallowed. */
export function hotkeyKeyDown(hk: HotkeyEdgeState): HotkeyEdgeResult {
  if (hk.isHeld) return { emit: null, isHeld: true };
  return { emit: hk.mode === 'hold' && hk.onStart ? hk.onStart : hk.onToggle, isHeld: true };
}

/** Key-up edge: hold mode emits onStop; toggle mode emits nothing. */
export function hotkeyKeyUp(hk: HotkeyEdgeState): HotkeyEdgeResult {
  if (!hk.isHeld) return { emit: null, isHeld: false };
  return { emit: hk.mode === 'hold' && hk.onStop ? hk.onStop : null, isHeld: false };
}

/** The three modifiers a binding can carry. Meta/Win is deliberately not bindable — see `toAccelerator`. */
export interface HotkeyModifiers {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export interface ParsedAccelerator extends HotkeyModifiers {
  /** The base key, i.e. the accelerator with its modifier prefixes stripped. */
  key: string;
}

/**
 * Split `Ctrl+Shift+F1` into its base key + modifier flags.
 *
 * A plain single-key accelerator parses to zero modifiers, which is what makes
 * every pre-multi-key persisted binding keep working with no migration.
 */
export function parseAccelerator(accel: string): ParsedAccelerator {
  const parts = accel.split('+');
  const key = parts.pop() ?? '';
  const mods = parts.map((p) => p.toLowerCase());
  return {
    key,
    // 'Control'/'CommandOrControl' are accepted as aliases so a hand-edited
    // settings.json written in Electron's own accelerator dialect still binds.
    ctrl: mods.includes('ctrl') || mods.includes('control') || mods.includes('commandorcontrol'),
    alt: mods.includes('alt'),
    shift: mods.includes('shift'),
  };
}

export function hasModifiers(m: HotkeyModifiers): boolean {
  return m.ctrl || m.alt || m.shift;
}

/**
 * Whether a binding's modifiers accept the currently-pressed modifier state.
 *
 * The asymmetry is load-bearing. A binding with NO modifiers ignores modifier
 * state entirely — that is the pre-multi-key behavior, and keeping it is what
 * stops a bare PTT key dying the moment the user holds Shift to sprint. A
 * binding WITH modifiers requires them exactly, so `Alt+G` can't also fire on
 * `Ctrl+Alt+G`.
 */
export function matchesModifiers(binding: HotkeyModifiers, pressed: HotkeyModifiers): boolean {
  if (!hasModifiers(binding)) return true;
  return binding.ctrl === pressed.ctrl && binding.alt === pressed.alt && binding.shift === pressed.shift;
}

/**
 * Of the entries that already matched on base key, which should actually fire.
 *
 * Both dispatch loops fire EVERY matching entry (two actions may deliberately
 * share a key), so without this, binding both `M` and `Shift+M` would make
 * Shift+M fire both. A matching modified binding therefore suppresses the
 * bare-key ones on that same physical key; exact matching already discriminates
 * between two modified bindings, so bare-vs-modified is the only ambiguity left.
 */
export function selectMatchingHotkeys<T extends HotkeyModifiers>(
  candidates: readonly T[],
  pressed: HotkeyModifiers,
): T[] {
  const matching = candidates.filter((c) => matchesModifiers(c, pressed));
  const modified = matching.filter(hasModifiers);
  return modified.length > 0 ? modified : matching;
}
