// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { readMidiLearn, resetMidiLearn, setMidiStatus } from '../../lib/midiLearn';
import { readSetting, writeSettings } from '../../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { KeybindingsTab } from './KeybindingsTab';

/**
 * The soundboard's trigger rows in Settings → Keybindings: what each row writes
 * and shows, driven through the tab so every level that threads a binding counts.
 */

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
    },
  } as unknown as typeof window.chickadee;
});

beforeEach(() => {
  resetMidiLearn();
  setMidiStatus(true, 1);
  writeSettings({
    midiEnabled: true,
    soundboardEnabled: true,
    soundboardCustomEnabled: true,
    soundboardHotkeys: [],
    soundboardMidiNotes: [],
    soundboardGroupHotkeys: {},
    soundboardGroupMidiNotes: {},
  });
});

afterEach(cleanup);

async function renderTab() {
  const view = render(<KeybindingsTab />);
  await act(async () => {});
  /** The row labelled `label`: a position ("Position 3") or a group ("Drums"). */
  const row = (label: string): HTMLElement =>
    view.getAllByText(label).map((el) => el.closest('.settings-row')).find(Boolean) as HTMLElement;
  return { ...view, row };
}

/** The row's button titled or labelled `name`. */
const button = (row: HTMLElement, name: string): HTMLButtonElement =>
  [...row.querySelectorAll('button')].find((b) => b.title === name || b.getAttribute('aria-label') === name)!;

describe('KeybindingsTab trigger rows', () => {
  it('binds a key to a position past the end of the stored list', async () => {
    const { row } = await renderTab();
    const rebind = row('Position 21').querySelector('.rebind') as HTMLButtonElement;

    fireEvent.click(rebind);
    fireEvent.keyDown(rebind, { code: 'F5', key: 'F5' });
    const stored = readSetting('soundboardHotkeys');
    expect(stored).toHaveLength(SOUNDBOARD_POSITION_COUNT);
    expect(stored[20]).toBe('F5');
  });

  it("clears a position's pad, and a group's key and pad", async () => {
    writeSettings({ soundboardMidiNotes: [null, null, null, 60], soundboardGroupHotkeys: { g1: 'F2' }, soundboardGroupMidiNotes: { g1: 61 } });
    const { row } = await renderTab();

    fireEvent.click(button(row('Position 4'), 'Clear the MIDI note for position 4'));
    expect(readSetting('soundboardMidiNotes')[3]).toBeNull();
    fireEvent.click(button(row('Drums'), 'Clear Drums keybind'));
    expect(readSetting('soundboardGroupHotkeys')).toEqual({ g1: '' });
    fireEvent.click(button(row('Drums'), 'Clear the MIDI note for "Drums"'));
    expect(readSetting('soundboardGroupMidiNotes')).toEqual({ g1: null });
  });

  it('warns about a shared key and a shared note on both rows', async () => {
    writeSettings({
      soundboardHotkeys: ['F1'],
      soundboardGroupHotkeys: { g1: 'F1' },
      soundboardMidiNotes: [60],
      soundboardGroupMidiNotes: { g1: 60 },
    });
    const { row } = await renderTab();

    for (const label of ['Position 1', 'Drums']) {
      expect(row(label).querySelectorAll('.keybind-row__conflict')).toHaveLength(2);
    }
  });

  // A position plays custom clips, so with them off its key is as dead as its pad.
  it('greys every position and group, key and pad alike, while custom sounds are off', async () => {
    writeSettings({
      soundboardCustomEnabled: false,
      soundboardHotkeys: ['F1'],
      soundboardMidiNotes: [60],
      soundboardGroupHotkeys: { g1: 'F2' },
      soundboardGroupMidiNotes: { g1: 61 },
    });
    const { row } = await renderTab();

    for (const label of ['Position 1', 'Position 25', 'Drums']) {
      expect([...row(label).querySelectorAll('button')].map((b) => b.disabled)).not.toContain(false);
    }
    // The panel's key follows the soundboard switch, not custom sounds.
    expect(button(row('Soundboard Panel Key'), 'Assign a MIDI note to the soundboard panel').disabled).toBe(false);
  });
});

describe('KeybindingsTab MIDI', () => {
  it('says how many controllers are connected, and arms the one Learn that was clicked', async () => {
    const { getByText, getAllByText } = await renderTab();
    expect(getByText('1 device connected.')).toBeTruthy();

    act(() => setMidiStatus(true, 2));
    expect(getByText('2 devices connected.')).toBeTruthy();

    fireEvent.click(getAllByText('Learn')[0]);
    expect(readMidiLearn().learnTarget).toBe('muteKey');
    expect(getAllByText('Press a pad…')).toHaveLength(1);
  });
});
