import { describe, expect, it } from 'vitest';
import {
  SOUNDBOARD_POSITION_COUNT,
  bindingsSignature,
  isTextEntryTarget,
  normalizeHotkeys,
  normalizeMidiNotes,
  resolveKeyBindings,
  resolveMidiBindings,
} from './soundboardPositions';

describe('normalizeHotkeys', () => {
  // `??` only catches null/undefined, so a hand-edited settings.json holding
  // any of these would otherwise reach the registration path as-is.
  it('yields a full unbound set for any non-array value', () => {
    for (const bad of [undefined, null, {}, 'F1', 42, true]) {
      const result = normalizeHotkeys(bad);
      expect(result).toHaveLength(SOUNDBOARD_POSITION_COUNT);
      expect(result.every((k) => k === '')).toBe(true);
    }
  });

  it('pads a short array and truncates a long one', () => {
    expect(normalizeHotkeys(['F1', 'F2'], 4)).toEqual(['F1', 'F2', '', '']);
    expect(normalizeHotkeys(['a', 'b', 'c', 'd', 'e'], 3)).toEqual(['a', 'b', 'c']);
  });

  it('coerces non-string elements to unbound without shifting the rest', () => {
    expect(normalizeHotkeys(['F1', 5, null, 'F4'], 4)).toEqual(['F1', '', '', 'F4']);
  });
});

describe('normalizeMidiNotes', () => {
  it('yields a full unbound set for any non-array value', () => {
    expect(normalizeMidiNotes('nope')).toHaveLength(SOUNDBOARD_POSITION_COUNT);
    expect(normalizeMidiNotes('nope').every((n) => n === null)).toBe(true);
  });

  it('keeps valid note numbers and rejects out-of-range or non-integer ones', () => {
    expect(normalizeMidiNotes([36, 127, 0, -1, 128, 3.5, '60'], 7)).toEqual([36, 127, 0, null, null, null, null]);
  });
});

describe('resolveKeyBindings', () => {
  it('drops unbound positions and keeps the index of the rest', () => {
    expect(resolveKeyBindings(['F1', '', 'F3'])).toEqual([
      { position: 0, key: 'F1' },
      { position: 2, key: 'F3' },
    ]);
  });

  // isHeld is per hotkey entry, so two entries sharing a keyCode would each
  // emit and one press would fire two clips.
  it('dedupes a repeated key, first position winning', () => {
    expect(resolveKeyBindings(['F1', 'F1'])).toEqual([{ position: 0, key: 'F1' }]);
  });

  it('returns [] when nothing is bound', () => {
    expect(resolveKeyBindings(['', '', ''])).toEqual([]);
  });
});

describe('bindingsSignature', () => {
  it('is stable across a rebuilt-but-equal binding list', () => {
    const a = bindingsSignature(resolveKeyBindings(['F1', '', 'F3']), true);
    const b = bindingsSignature(resolveKeyBindings(['F1', '', 'F3']), true);
    expect(a).toBe(b);
  });

  it('changes when a key changes', () => {
    const a = bindingsSignature(resolveKeyBindings(['F1']), true);
    expect(bindingsSignature(resolveKeyBindings(['F2']), true)).not.toBe(a);
  });

  it('changes when a binding moves to a different position', () => {
    const a = bindingsSignature(resolveKeyBindings(['F1', '']), true);
    expect(bindingsSignature(resolveKeyBindings(['', 'F1']), true)).not.toBe(a);
  });

  // Global vs focused-only is registered differently in main (keyCode vs
  // inputCode only), so it has to be part of the signature.
  it('changes when the global flag flips', () => {
    const bindings = resolveKeyBindings(['F1']);
    expect(bindingsSignature(bindings, true)).not.toBe(bindingsSignature(bindings, false));
  });
});

describe('resolveMidiBindings', () => {
  it('maps note to position, skipping unbound entries', () => {
    expect([...resolveMidiBindings([36, null, 38])]).toEqual([
      [36, 0],
      [38, 2],
    ]);
  });

  it('dedupes a repeated note, first position winning', () => {
    expect([...resolveMidiBindings([36, 36])]).toEqual([[36, 0]]);
  });
});

describe('isTextEntryTarget', () => {
  it('is true for text entry elements', () => {
    expect(isTextEntryTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('is false elsewhere, including the body a global keypress lands on', () => {
    expect(isTextEntryTarget({ tagName: 'DIV' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'BODY' })).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });

  it('is case-insensitive about the tag name', () => {
    expect(isTextEntryTarget({ tagName: 'input' })).toBe(true);
  });
});
