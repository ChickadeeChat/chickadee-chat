// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { writeSettings } from '../../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { SoundboardPositionsSection } from './SoundboardPositionsSection';

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
    },
  } as unknown as typeof window.chickadee;
});

afterEach(cleanup);

describe('SoundboardPositionsSection', () => {
  // A position plays custom clips, so with them off its key is as dead as its pad.
  it('greys every position and group, key and pad alike, while custom sounds are off', async () => {
    const hotkeys = Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => (i === 0 ? 'F1' : ''));
    const midiNotes = Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => (i === 0 ? 60 : null));
    writeSettings({ midiEnabled: true });

    const { container } = render(
      <SoundboardPositionsSection
        soundboardPanelKey=""
        onChangeSoundboardPanelKey={vi.fn()}
        soundboardEnabled
        hotkeys={hotkeys}
        onChangeHotkeys={vi.fn()}
        midiNotes={midiNotes}
        onChangeMidiNotes={vi.fn()}
        groupHotkeys={{ g1: 'F2' }}
        onChangeGroupHotkeys={vi.fn()}
        groupMidiNotes={{ g1: 61 }}
        onChangeGroupMidiNotes={vi.fn()}
        midiAvailable
        learnTarget={null}
        onChangeLearnTarget={vi.fn()}
        disabled
      />,
    );
    await act(async () => {});

    const [panel, ...triggers] = container.querySelectorAll('.kb-position-row');
    expect(triggers).toHaveLength(SOUNDBOARD_POSITION_COUNT + 1);
    // The panel's key follows the soundboard switch, not custom sounds.
    expect([...panel!.querySelectorAll('button')].some((b) => b.disabled)).toBe(false);
    for (const row of triggers) {
      expect([...row.querySelectorAll('button')].map((b) => b.disabled)).not.toContain(false);
    }
  });
});
