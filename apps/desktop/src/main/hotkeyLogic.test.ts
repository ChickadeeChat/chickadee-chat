import { describe, expect, it } from 'vitest';
import {
  acceleratorToInputCode,
  acceleratorToKeyCode,
  hotkeyKeyDown,
  hotkeyKeyUp,
  matchesModifiers,
  parseAccelerator,
  selectMatchingHotkeys,
} from './hotkeyLogic';

const keymap = { F13: 100, ArrowUp: 57416, Space: 57 } as Record<string, number>;

describe('acceleratorToKeyCode', () => {
  it('maps arrow accelerators through their uiohook Arrow* names', () => {
    expect(acceleratorToKeyCode('Up', keymap)).toBe(57416);
  });

  it('maps named keys directly and unknown keys to null', () => {
    expect(acceleratorToKeyCode('F13', keymap)).toBe(100);
    expect(acceleratorToKeyCode('NoSuchKey', keymap)).toBeNull();
  });
});

describe('acceleratorToInputCode', () => {
  it('maps letters, digits, and arrows to KeyboardEvent codes', () => {
    expect(acceleratorToInputCode('V')).toBe('KeyV');
    expect(acceleratorToInputCode('3')).toBe('Digit3');
    expect(acceleratorToInputCode('Left')).toBe('ArrowLeft');
  });

  it('passes named keys through as-is', () => {
    expect(acceleratorToInputCode('F13')).toBe('F13');
    expect(acceleratorToInputCode('Space')).toBe('Space');
  });
});

describe('hotkey edges', () => {
  const holdHk = { mode: 'hold' as const, isHeld: false, onStart: 'start', onToggle: 'toggle', onStop: 'stop' };
  const toggleHk = { mode: 'toggle' as const, isHeld: false, onStart: 'start', onToggle: 'toggle', onStop: 'stop' };

  it('hold mode: down emits start, up emits stop', () => {
    const down = hotkeyKeyDown(holdHk);
    expect(down).toEqual({ emit: 'start', isHeld: true });
    expect(hotkeyKeyUp({ ...holdHk, isHeld: true })).toEqual({ emit: 'stop', isHeld: false });
  });

  it('toggle mode: down emits toggle, up emits nothing', () => {
    expect(hotkeyKeyDown(toggleHk)).toEqual({ emit: 'toggle', isHeld: true });
    expect(hotkeyKeyUp({ ...toggleHk, isHeld: true })).toEqual({ emit: null, isHeld: false });
  });

  it('swallows OS key-repeat (down while already held) and stray key-ups', () => {
    expect(hotkeyKeyDown({ ...holdHk, isHeld: true })).toEqual({ emit: null, isHeld: true });
    expect(hotkeyKeyUp(holdHk)).toEqual({ emit: null, isHeld: false });
  });

  it('a hold-mode hotkey without onStart falls back to onToggle on key-down', () => {
    expect(hotkeyKeyDown({ mode: 'hold', isHeld: false, onToggle: 'toggle' }).emit).toBe('toggle');
  });
});

describe('parseAccelerator', () => {
  it('parses a bare key as zero modifiers', () => {
    // This is what lets every pre-multi-key persisted binding keep working
    // with no migration: a plain 'F1' is simply a binding with no modifiers.
    expect(parseAccelerator('F1')).toEqual({ key: 'F1', ctrl: false, alt: false, shift: false });
    expect(parseAccelerator('V')).toEqual({ key: 'V', ctrl: false, alt: false, shift: false });
  });

  it('splits modifier prefixes off the base key', () => {
    expect(parseAccelerator('Shift+F1')).toEqual({ key: 'F1', ctrl: false, alt: false, shift: true });
    expect(parseAccelerator('Alt+G')).toEqual({ key: 'G', ctrl: false, alt: true, shift: false });
    expect(parseAccelerator('Ctrl+Alt+Shift+G')).toEqual({ key: 'G', ctrl: true, alt: true, shift: true });
  });

  it('accepts Electron accelerator dialect aliases for Ctrl', () => {
    expect(parseAccelerator('Control+M').ctrl).toBe(true);
    expect(parseAccelerator('CommandOrControl+M').ctrl).toBe(true);
    expect(parseAccelerator('ctrl+M').ctrl).toBe(true);
  });
});

const NONE = { ctrl: false, alt: false, shift: false };
const SHIFT = { ctrl: false, alt: false, shift: true };
const ALT = { ctrl: false, alt: true, shift: false };
const CTRL_SHIFT = { ctrl: true, alt: false, shift: true };

describe('matchesModifiers', () => {
  it('lets a bare binding fire whatever modifiers are held', () => {
    // Load-bearing: players hold Shift to sprint and Ctrl to crouch, so a bare
    // PTT key that demanded an exact match would die exactly when it is needed.
    expect(matchesModifiers(NONE, NONE)).toBe(true);
    expect(matchesModifiers(NONE, SHIFT)).toBe(true);
    expect(matchesModifiers(NONE, CTRL_SHIFT)).toBe(true);
  });

  it('requires an exact match once a binding carries modifiers', () => {
    expect(matchesModifiers(SHIFT, SHIFT)).toBe(true);
    expect(matchesModifiers(SHIFT, NONE)).toBe(false);
    // Alt+G must not also fire on Ctrl+Alt+G.
    expect(matchesModifiers(SHIFT, CTRL_SHIFT)).toBe(false);
    expect(matchesModifiers(CTRL_SHIFT, SHIFT)).toBe(false);
    expect(matchesModifiers(ALT, SHIFT)).toBe(false);
  });
});

describe('selectMatchingHotkeys', () => {
  const bare = { id: 'bare', ...NONE };
  const alsoBare = { id: 'alsoBare', ...NONE };
  const shifted = { id: 'shifted', ...SHIFT };
  const alted = { id: 'alted', ...ALT };
  const ids = (list: { id: string }[]): string[] => list.map((e) => e.id);

  it('fires every matching entry when none carry modifiers', () => {
    // Two actions may deliberately share one key; that behaviour predates
    // multi-key bindings and must survive it.
    expect(ids(selectMatchingHotkeys([bare, alsoBare], NONE))).toEqual(['bare', 'alsoBare']);
  });

  it('suppresses bare bindings when a modified one matches', () => {
    // Binding both M and Shift+M must make Shift+M fire only the modified one.
    expect(ids(selectMatchingHotkeys([bare, shifted], SHIFT))).toEqual(['shifted']);
  });

  it('falls back to the bare binding when no modified one matches', () => {
    expect(ids(selectMatchingHotkeys([bare, shifted], NONE))).toEqual(['bare']);
    expect(ids(selectMatchingHotkeys([bare, shifted], ALT))).toEqual(['bare']);
  });

  it('discriminates between two modified bindings by exact match', () => {
    expect(ids(selectMatchingHotkeys([shifted, alted], SHIFT))).toEqual(['shifted']);
    expect(ids(selectMatchingHotkeys([shifted, alted], ALT))).toEqual(['alted']);
  });

  it('matches nothing when only modified bindings exist and none apply', () => {
    expect(selectMatchingHotkeys([shifted, alted], CTRL_SHIFT)).toEqual([]);
    expect(selectMatchingHotkeys([], SHIFT)).toEqual([]);
  });
});
