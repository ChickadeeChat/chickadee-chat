import { describe, expect, it } from 'vitest';
import {
  SOUNDBOARD_POSITION_COUNT,
  bindingsSignature,
  groupBindingsSignature,
  isTextEntryTarget,
  normalizeGroupHotkeys,
  normalizeGroupMidiNotes,
  normalizeHotkeys,
  normalizeMidiNote,
  normalizeMidiNotes,
  normalizePositionColors,
  positionBindingsByHash,
  positionKeysByHash,
  resolveGroupKeyBindings,
  resolveGroupMidiBindings,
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

describe('normalizePositionColors', () => {
  it('yields a full uncoloured set for any non-array value', () => {
    for (const bad of [undefined, null, {}, '#ff6700', 42, true]) {
      const result = normalizePositionColors(bad);
      expect(result).toHaveLength(SOUNDBOARD_POSITION_COUNT);
      expect(result.every((c) => c === '')).toBe(true);
    }
  });

  it('pads a short array and truncates a long one', () => {
    expect(normalizePositionColors(['#ff6700', '#14a38f'], 4)).toEqual(['#ff6700', '#14a38f', '', '']);
    expect(normalizePositionColors(['#111111', '#222222', '#333333'], 2)).toEqual(['#111111', '#222222']);
  });

  // A malformed entry must cost its own position and nothing else — these end up in a
  // `style` attribute and on the wire, so shifting would mis-colour every tile after it.
  it('collapses malformed entries to uncoloured without shifting the rest', () => {
    expect(normalizePositionColors(['#ff6700', 'red', '#fff', 42, null, '#14a38f'], 6)).toEqual([
      '#ff6700', '', '', '', '', '#14a38f',
    ]);
  });

  it('lowercases, so one colour has one persisted form', () => {
    expect(normalizePositionColors(['#FF6700'], 1)).toEqual(['#ff6700']);
  });
});

describe('normalizeMidiNote', () => {
  it('returns valid 0-127 integer notes as-is', () => {
    expect(normalizeMidiNote(0)).toBe(0);
    expect(normalizeMidiNote(60)).toBe(60);
    expect(normalizeMidiNote(127)).toBe(127);
  });

  it('rejects out-of-range, non-integer, or non-numeric values', () => {
    for (const bad of [-1, 128, 3.5, NaN, Infinity, '60', null, undefined, {}, []]) {
      expect(normalizeMidiNote(bad)).toBeNull();
    }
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

describe('positionKeysByHash', () => {
  const clips = [{ hash: 'aa' }, { hash: 'bb' }, { hash: 'cc' }];

  it('maps each clip onto the key bound to its position', () => {
    expect(positionKeysByHash(clips, ['F1', 'F2', 'F3'])).toEqual({ aa: 'F1', bb: 'F2', cc: 'F3' });
  });

  it('omits unbound positions rather than mapping them to an empty key', () => {
    expect(positionKeysByHash(clips, ['F1', '', 'F3'])).toEqual({ aa: 'F1', cc: 'F3' });
  });

  it('ignores keys past the end of the clip list, and clips past the end of the keys', () => {
    expect(positionKeysByHash([{ hash: 'aa' }], ['F1', 'F2'])).toEqual({ aa: 'F1' });
    expect(positionKeysByHash(clips, ['F1'])).toEqual({ aa: 'F1' });
  });

  it('follows reordering, since the mapping is derived and never stored', () => {
    const keys = ['F1', 'F2', 'F3'];
    const reordered = [clips[2], clips[0], clips[1]];
    expect(positionKeysByHash(reordered, keys)).toEqual({ cc: 'F1', aa: 'F2', bb: 'F3' });
  });
});

describe('positionBindingsByHash', () => {
  const clips = [{ hash: 'aa' }, { hash: 'bb' }, { hash: 'cc' }];

  it('reports the position AND the key for every clip that holds one', () => {
    expect(positionBindingsByHash(clips, ['F1', '', 'F3'])).toEqual({
      aa: { position: 0, key: 'F1' },
      // Present but unbound — the sounds manager reads presence as "this clip
      // CAN take a key", which is a different question from having one.
      bb: { position: 1, key: '' },
      cc: { position: 2, key: 'F3' },
    });
  });

  it('gives a clip past the last position no entry at all, so it offers no binding', () => {
    expect(positionBindingsByHash(clips, [], 2)).toEqual({
      aa: { position: 0, key: '' },
      bb: { position: 1, key: '' },
    });
  });

  it('treats a short key array as unbound rather than undefined', () => {
    expect(positionBindingsByHash(clips, ['F1']).cc).toEqual({ position: 2, key: '' });
  });
});

describe('normalizeGroupHotkeys', () => {
  it('returns empty object for non-objects or arrays', () => {
    for (const bad of [undefined, null, [], 'F1', 42, true]) {
      expect(normalizeGroupHotkeys(bad)).toEqual({});
    }
  });

  it('keeps valid string values and drops non-string values', () => {
    expect(normalizeGroupHotkeys({ g1: 'F1', g2: 42, g3: null, g4: 'Ctrl+G' })).toEqual({
      g1: 'F1',
      g4: 'Ctrl+G',
    });
  });
});

describe('normalizeGroupMidiNotes', () => {
  it('returns empty object for non-objects or arrays', () => {
    for (const bad of [undefined, null, [], '60', 42, true]) {
      expect(normalizeGroupMidiNotes(bad)).toEqual({});
    }
  });

  it('preserves valid 0-127 integer notes and maps others to null', () => {
    expect(normalizeGroupMidiNotes({ g1: 36, g2: 128, g3: -1, g4: 3.5, g5: '60', g6: null })).toEqual({
      g1: 36,
      g2: null,
      g3: null,
      g4: null,
      g5: null,
      g6: null,
    });
  });
});

describe('resolveGroupKeyBindings', () => {
  it('drops unbound entries and keeps id and key', () => {
    expect(resolveGroupKeyBindings({ g1: 'F1', g2: '', g3: 'F3' })).toEqual([
      { id: 'g1', key: 'F1' },
      { id: 'g3', key: 'F3' },
    ]);
  });

  it('dedupes repeated keys with first group winning', () => {
    expect(resolveGroupKeyBindings({ g1: 'F1', g2: 'F1' })).toEqual([{ id: 'g1', key: 'F1' }]);
  });

  it('follows the ordering of the passed groups list when provided', () => {
    const groups = [{ id: 'b' }, { id: 'a' }];
    expect(resolveGroupKeyBindings({ a: 'F1', b: 'F2' }, groups)).toEqual([
      { id: 'b', key: 'F2' },
      { id: 'a', key: 'F1' },
    ]);
  });
});

describe('groupBindingsSignature', () => {
  it('is stable across identical binding arrays', () => {
    const a = groupBindingsSignature([{ id: 'g1', key: 'F1' }], true);
    const b = groupBindingsSignature([{ id: 'g1', key: 'F1' }], true);
    expect(a).toBe(b);
  });

  it('changes when global flag or keys change', () => {
    const bindings = [{ id: 'g1', key: 'F1' }];
    expect(groupBindingsSignature(bindings, true)).not.toBe(groupBindingsSignature(bindings, false));
    expect(groupBindingsSignature([{ id: 'g1', key: 'F2' }], true)).not.toBe(groupBindingsSignature(bindings, true));
  });
});

describe('resolveGroupMidiBindings', () => {
  it('maps MIDI notes to group ids', () => {
    expect([...resolveGroupMidiBindings({ g1: 36, g2: null, g3: 40 })]).toEqual([
      [36, 'g1'],
      [40, 'g3'],
    ]);
  });

  it('dedupes repeated MIDI note with first group winning', () => {
    expect([...resolveGroupMidiBindings({ g1: 36, g2: 36 })]).toEqual([[36, 'g1']]);
  });

  it('follows group order when groups array is provided', () => {
    const groups = [{ id: 'g2' }, { id: 'g1' }];
    expect([...resolveGroupMidiBindings({ g1: 36, g2: 36 }, groups)]).toEqual([[36, 'g2']]);
  });
});

