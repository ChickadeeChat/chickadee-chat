// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { writeSettings } from '../../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { SoundboardHotkeyProfile } from './SoundboardHotkeyProfile';

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
    },
  } as unknown as typeof window.chickadee;
});

afterEach(cleanup);

describe('SoundboardHotkeyProfile', () => {
  // The Keybindings tab warns on the same notes; one editor staying silent
  // leaves a pad that never fires with nothing to say why.
  it('warns on every position and group sharing a MIDI note', async () => {
    const midiNotes = Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => (i < 2 ? 60 : null));
    writeSettings({ midiEnabled: true, soundboardMidiNotes: midiNotes, soundboardGroupMidiNotes: { g1: 60 } });

    const { container } = render(
      <SoundboardHotkeyProfile
        hotkeys={Array(SOUNDBOARD_POSITION_COUNT).fill('')}
        onBindPositionKey={vi.fn()}
        midiNotes={midiNotes}
        onBindPositionMidiNote={vi.fn()}
        learnTarget={null}
        onChangeLearnTarget={vi.fn()}
        positionColors={null}
        onEditPositionColor={vi.fn()}
        groupHotkeys={{}}
        onBindGroupKey={vi.fn()}
        groupMidiNotes={{ g1: 60 }}
        onBindGroupMidiNote={vi.fn()}
        midiAvailable
        disabled={false}
      />,
    );
    await act(async () => {});

    const warned = [...container.querySelectorAll('.soundboard-profile__row')].map(
      (row) => row.querySelector('.keybind-row__conflict')?.textContent ?? null,
    );
    expect(warned.slice(0, 3).map((w) => w !== null)).toEqual([true, true, false]);
    expect(warned.at(-1)).toMatch(/note/);
  });
});
