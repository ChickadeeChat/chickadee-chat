// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { readMidiLearn, resetMidiLearn, setMidiStatus } from '../../lib/midiLearn';
import { readSetting, writeSettings } from '../../lib/settings';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';

beforeEach(() => {
  resetMidiLearn();
  setMidiStatus(true, ['Launchpad X']);
  writeSettings({
    midiEnabled: true,
    muteKey: 'F1',
    deafenKey: 'F1',
    cameraKey: '',
    keybindMidiNotes: { muteKey: 60, deafenKey: 60 },
    soundboardHotkeys: [],
    soundboardMidiNotes: [],
    soundboardGroupHotkeys: {},
    soundboardGroupMidiNotes: {},
  });
});

afterEach(cleanup);

const buttons = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll('button')];

describe('BindingRow', () => {
  it('edits its own setting and names its controls after its action', () => {
    const { container, getByLabelText, getByTitle } = render(<BindingRow row={ROWS.muteKey} />);
    fireEvent.click(getByLabelText('Clear Mute keybind'));
    expect(readSetting('muteKey')).toBe('');
    expect(readSetting('deafenKey')).toBe('F1');
    fireEvent.click(getByTitle('Clear the MIDI note for Mute'));
    expect(readSetting('keybindMidiNotes')).toEqual({ muteKey: null, deafenKey: 60 });
    expect(container.querySelector('.settings-row')).toBeTruthy();
  });

  it('warns about a key and a note another action shares', () => {
    const { container } = render(<BindingRow row={ROWS.muteKey} />);
    const warnings = [...container.querySelectorAll('.keybind-row__conflict')].map((el) => el.textContent);
    expect(warnings).toHaveLength(2);
    for (const warning of warnings) expect(warning).toContain('Deafen');
  });

  it('disarms its learn when its row unmounts', () => {
    const { getByText, unmount } = render(<BindingRow row={ROWS.cameraKey} />);
    fireEvent.click(getByText('Learn'));
    expect(readMidiLearn().learnTarget).toBe('cameraKey');
    unmount();
    expect(readMidiLearn().learnTarget).toBeNull();
  });

  it('greys both controls when its feature is off', () => {
    const { container } = render(<BindingRow row={ROWS.cameraKey} disabled />);
    expect(buttons(container).length).toBeGreaterThan(1);
    expect(buttons(container).map((b) => b.disabled)).not.toContain(false);
  });
});
