import { describe, it, expect } from 'vitest';
import type { KeyboardEvent } from 'react';
import { toAccelerator } from './accelerator';
import type { AcceleratorCapture } from './accelerator';

interface Mods {
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

/**
 * toAccelerator reads `code` and the four modifier flags — never `key`. Tests
 * that care about the code-vs-key distinction pass a deliberately conflicting
 * `key` to prove which one is actually consulted.
 */
const capture = (code: string, mods: Mods = {}, key = ''): AcceleratorCapture =>
  toAccelerator({
    code,
    key,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...mods,
  } as KeyboardEvent);

/** The accelerator string, or null for anything not captured as a binding. */
const acc = (code: string, mods: Mods = {}, key = ''): string | null => {
  const result = capture(code, mods, key);
  return result.status === 'ok' ? result.accelerator : null;
};

describe('toAccelerator base keys', () => {
  it('derives letters and digits from the physical code', () => {
    expect(acc('KeyA')).toBe('A');
    expect(acc('KeyZ')).toBe('Z');
    expect(acc('Digit5')).toBe('5');
  });

  it('passes through function keys F1-F24 and rejects out-of-range', () => {
    expect(acc('F1')).toBe('F1');
    expect(acc('F12')).toBe('F12');
    expect(acc('F24')).toBe('F24');
    expect(capture('F25').status).toBe('pending');
  });

  it('maps arrow codes to short names', () => {
    expect(acc('ArrowUp')).toBe('Up');
    expect(acc('ArrowDown')).toBe('Down');
    expect(acc('ArrowLeft')).toBe('Left');
    expect(acc('ArrowRight')).toBe('Right');
  });

  it('passes through named navigation keys, CapsLock, and the numpad', () => {
    expect(acc('Space')).toBe('Space');
    expect(acc('Tab')).toBe('Tab');
    expect(acc('Insert')).toBe('Insert');
    expect(acc('Delete')).toBe('Delete');
    expect(acc('Home')).toBe('Home');
    expect(acc('End')).toBe('End');
    expect(acc('PageUp')).toBe('PageUp');
    expect(acc('PageDown')).toBe('PageDown');
    expect(acc('CapsLock')).toBe('CapsLock');
    // Numpad codes are physical, so they bind with NumLock in either state —
    // and pass straight through to UiohookKey.Numpad* / input.code unchanged.
    expect(acc('Numpad1')).toBe('Numpad1');
    expect(acc('Numpad0')).toBe('Numpad0');
  });

  it('reads the physical code, never the layout-dependent key', () => {
    // An AZERTY 'A' keycap reports code 'KeyQ'. Binding the key name would
    // produce an accelerator that then matched the wrong physical key on both
    // dispatch paths, which are physical.
    expect(acc('KeyQ', {}, 'a')).toBe('Q');
  });
});

describe('toAccelerator pending captures', () => {
  it('treats a lone modifier as pending so a combo can still be completed', () => {
    // This is what makes "hold Shift, then press F1" work as one gesture:
    // the Shift press must not commit or cancel the capture.
    expect(capture('ShiftLeft', { shiftKey: true }).status).toBe('pending');
    expect(capture('ControlLeft', { ctrlKey: true }).status).toBe('pending');
    expect(capture('AltLeft', { altKey: true }).status).toBe('pending');
    expect(capture('MetaLeft', { metaKey: true }).status).toBe('pending');
  });

  it('treats unsupported keys as pending rather than binding them', () => {
    expect(capture('Escape').status).toBe('pending');
    expect(capture('Semicolon').status).toBe('pending');
    expect(capture('Backquote').status).toBe('pending');
  });
});

describe('toAccelerator modifiers', () => {
  it('prefixes modifiers in a fixed Ctrl, Alt, Shift order', () => {
    expect(acc('F1', { shiftKey: true })).toBe('Shift+F1');
    expect(acc('KeyG', { altKey: true })).toBe('Alt+G');
    expect(acc('KeyM', { ctrlKey: true })).toBe('Ctrl+M');
    // Order is fixed regardless of which flags are set, so one physical combo
    // only ever produces one string — bindings are compared as plain strings.
    expect(acc('KeyG', { shiftKey: true, ctrlKey: true, altKey: true })).toBe('Ctrl+Alt+Shift+G');
    expect(acc('KeyG', { altKey: true, shiftKey: true })).toBe('Alt+Shift+G');
  });

  it('captures Shift+digit, which reading e.key would make impossible', () => {
    // On a US layout Shift+2 arrives as key '@', which matches no single-key
    // pattern — the capture would sit at "Press a key" forever.
    expect(acc('Digit2', { shiftKey: true }, '@')).toBe('Shift+2');
    expect(acc('Digit7', { shiftKey: true }, '&')).toBe('Shift+7');
  });
});

describe('toAccelerator blocked combos', () => {
  it('refuses combos the OS claims, with a reason to show the user', () => {
    for (const [code, mods] of [
      ['F4', { altKey: true }],
      ['Tab', { altKey: true }],
      ['Space', { altKey: true }],
    ] as const) {
      const result = capture(code, mods);
      expect(result.status).toBe('blocked');
      if (result.status === 'blocked') expect(result.reason).toBeTruthy();
    }
  });

  it('refuses any Windows-key combo, however valid the base key', () => {
    const result = capture('KeyG', { metaKey: true });
    expect(result.status).toBe('blocked');
  });

  it('still allows the same base keys without the reserved modifier', () => {
    expect(acc('F4')).toBe('F4');
    expect(acc('Tab')).toBe('Tab');
    expect(acc('Space')).toBe('Space');
    expect(acc('F4', { ctrlKey: true })).toBe('Ctrl+F4');
  });
});
