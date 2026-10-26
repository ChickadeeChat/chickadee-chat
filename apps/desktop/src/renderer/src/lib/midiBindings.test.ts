import { describe, expect, it } from 'vitest';
import { normalizeKeybindMidiNotes, resolveNoteBindings } from './midiBindings';
import { SOUNDBOARD_POSITION_COUNT } from './soundboardPositions';

/** Positions are index-aligned to a fixed-length array; build one from a sparse map. */
function positions(notes: Record<number, number>): (number | null)[] {
  return Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => notes[i] ?? null);
}

const gatesOn = { chatEnabled: true, soundboardEnabled: true, soundboardCustomEnabled: true };
const empty = { ...gatesOn, keybindNotes: {}, positionNotes: positions({}), groupNotes: {} };

describe('resolveNoteBindings', () => {
  it('maps each family onto its own id shape', () => {
    const map = resolveNoteBindings({
      ...gatesOn,
      keybindNotes: { muteKey: 36 },
      positionNotes: positions({ 0: 37 }),
      groupNotes: { g1: 38 },
    });

    expect(map.get(36)).toBe('muteKey');
    expect(map.get(37)).toBe('position:0');
    expect(map.get(38)).toBe('group:g1');
  });

  it('skips unbound notes', () => {
    const map = resolveNoteBindings({
      ...empty,
      keybindNotes: { muteKey: null, deafenKey: 40 },
    });

    expect(map.has(40)).toBe(true);
    expect([...map.values()]).toEqual(['deafenKey']);
  });

  // Preserves the precedence the three separate binding families had before
  // they were collapsed: the panel note outranked groups, groups outranked
  // positions.
  it('resolves a duplicate note to the action, then the group, then the position', () => {
    const all = resolveNoteBindings({
      ...gatesOn,
      keybindNotes: { soundboardPanelKey: 50 },
      positionNotes: positions({ 0: 50 }),
      groupNotes: { g1: 50 },
    });
    expect(all.get(50)).toBe('soundboardPanelKey');

    const groupOverPosition = resolveNoteBindings({
      ...gatesOn,
      keybindNotes: {},
      positionNotes: positions({ 0: 50 }),
      groupNotes: { g1: 50 },
    });
    expect(groupOverPosition.get(50)).toBe('group:g1');
  });

  it('gives a duplicate note within one family to the first entry', () => {
    const map = resolveNoteBindings({ ...empty, positionNotes: positions({ 3: 60, 7: 60 }) });
    expect(map.get(60)).toBe('position:3');
  });

  // Group order is drag-reorderable and decides which group owns a shared note,
  // so it must beat the persisted record's insertion order.
  it('lets group display order pick the winner of a duplicate note', () => {
    const groupNotes = { first: 61, second: 61 };

    expect(resolveNoteBindings({ ...empty, groupNotes }).get(61)).toBe('group:first');
    expect(
      resolveNoteBindings({ ...empty, groupNotes, groups: [{ id: 'second' }, { id: 'first' }] }).get(61),
    ).toBe('group:second');
  });

  it('ignores a group with no note and one absent from the record', () => {
    const map = resolveNoteBindings({
      ...empty,
      groupNotes: { g1: null },
      groups: [{ id: 'g1' }, { id: 'missing' }],
    });
    expect(map.size).toBe(0);
  });

  it('binds note 0, which is falsy but valid', () => {
    expect(resolveNoteBindings({ ...empty, keybindNotes: { muteKey: 0 } }).get(0)).toBe('muteKey');
  });
});

describe('normalizeKeybindMidiNotes', () => {
  it('keeps valid notes and nulls invalid ones', () => {
    expect(
      normalizeKeybindMidiNotes({ muteKey: 60, deafenKey: 128, cameraKey: '60', ttsStopKey: 3.5 }),
    ).toEqual({ muteKey: 60, deafenKey: null, cameraKey: null, ttsStopKey: null });
  });

  it('drops keys that are not bindable actions', () => {
    expect(normalizeKeybindMidiNotes({ muteKey: 60, nonsenseKey: 61 })).toEqual({ muteKey: 60 });
  });

  it('coerces a non-object to an empty record', () => {
    expect(normalizeKeybindMidiNotes(null)).toEqual({});
    expect(normalizeKeybindMidiNotes([1, 2])).toEqual({});
    expect(normalizeKeybindMidiNotes('nope')).toEqual({});
  });
});

describe('resolveNoteBindings gates', () => {
  it('lets a live action keep a note a switched-off one shares', () => {
    const map = resolveNoteBindings({
      ...empty,
      chatEnabled: false,
      keybindNotes: { chatPanelKey: 40, leaveRoomKey: 40 },
    });
    expect(map.get(40)).toBe('leaveRoomKey');
  });

  it('keeps the note that stops speech bound with chat off', () => {
    // Presence announcements still read aloud with chat off, so the pad that
    // cancels them has to keep working.
    const map = resolveNoteBindings({ ...empty, chatEnabled: false, keybindNotes: { ttsStopKey: 13, chatPanelKey: 11 } });
    expect(map.get(13)).toBe('ttsStopKey');
    expect(map.has(11)).toBe(false);
  });

  it('drops the soundboard panel note when the soundboard is off', () => {
    const map = resolveNoteBindings({ ...empty, soundboardEnabled: false, keybindNotes: { soundboardPanelKey: 14 } });
    expect(map.has(14)).toBe(false);
  });

  it('drops position and group notes when custom sounds are off', () => {
    const map = resolveNoteBindings({
      ...empty,
      soundboardCustomEnabled: false,
      keybindNotes: { soundboardPanelKey: 14 },
      positionNotes: positions({ 0: 37 }),
      groupNotes: { g1: 38 },
    });
    expect([...map.entries()]).toEqual([[14, 'soundboardPanelKey']]);
  });
});
