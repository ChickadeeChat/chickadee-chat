// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { writeKeyHookBlocked } from '../../lib/keyHook';
import { readMidiLearn, resetMidiLearn, setMidiLastPress, setMidiStatus } from '../../lib/midiLearn';
import { writeSettings } from '../../lib/settings';
import { KeybindingsTab } from './KeybindingsTab';
import { JumpContext } from './settingsJump';

/** Settings → Keybindings' soundboard block: the panel key and the jump to the Positions view. */

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

beforeEach(() => {
  resetMidiLearn();
  setMidiStatus(true, ['Launchpad X']);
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
  const jumpTo = vi.fn();
  const view = render(
    <JumpContext.Provider value={{ target: null, jumpTo }}>
      <KeybindingsTab />
    </JumpContext.Provider>,
  );
  await act(async () => {});
  /** The settings row labelled `label`. */
  const row = (label: string): HTMLElement =>
    view.getAllByText(label).map((el) => el.closest('.settings-row')).find(Boolean) as HTMLElement;
  return { ...view, row, jumpTo };
}

/** The row's button titled or labelled `name`. */
const button = (row: HTMLElement, name: string): HTMLButtonElement =>
  [...row.querySelectorAll('button')].find((b) => b.title === name || b.getAttribute('aria-label') === name)!;

describe('KeybindingsTab keyboard hook', () => {
  const FOCUS_ONLY = 'Keybinds work only while Chickadee is focused';

  it("says keys work only while focused when main's hook could not start", async () => {
    writeKeyHookBlocked(true);
    try {
      const { getByText } = await renderTab();
      expect(getByText(FOCUS_ONLY)).toBeTruthy();
    } finally {
      act(() => writeKeyHookBlocked(false));
    }
  });

  it('says nothing while the hook runs', async () => {
    const { queryByText } = await renderTab();
    expect(queryByText(FOCUS_ONLY)).toBeNull();
  });
});

describe('KeybindingsTab soundboard', () => {
  it('links to the Positions view instead of editing positions and groups itself', async () => {
    const { jumpTo, queryByText, getByText } = await renderTab();
    expect(queryByText('Position 1')).toBeNull();
    expect(queryByText('Drums')).toBeNull();

    fireEvent.click(getByText('Edit in Soundboard'));
    expect(jumpTo).toHaveBeenCalledWith({ tab: 'soundboard', section: 'section-soundboard-positions' });
  });

  // A position plays custom clips, so with them off its keys are as dead as its pads.
  it('greys the link while custom sounds are off, but not the panel key', async () => {
    writeSettings({ soundboardCustomEnabled: false });
    const { row } = await renderTab();

    expect(row('Trigger positions and groups').classList.contains('is-disabled')).toBe(true);
    // The panel's key follows the soundboard switch, not custom sounds.
    expect(button(row('Soundboard Panel Key'), 'Assign a MIDI note to Soundboard panel').disabled).toBe(false);
  });
});

describe('KeybindingsTab feature gate', () => {
  const live = (row: HTMLElement): boolean => [...row.querySelectorAll('button')].every((b) => !b.disabled);

  it('greys the rows the key and MIDI paths drop with chat off, and leaves Stop speech reachable', async () => {
    writeSettings({ chatEnabled: false });
    const { row } = await renderTab();

    expect(live(row('Chat Panel Key'))).toBe(false);
    expect(live(row('Read aloud key'))).toBe(false);
    expect(live(row('Stop speech key'))).toBe(true);
  });

  it('greys the three soundboard rows with the soundboard off', async () => {
    writeSettings({ soundboardEnabled: false });
    const { row } = await renderTab();

    for (const label of ['Soundboard Panel Key', 'Stop All Sounds Key', 'Mute Soundboard Key']) {
      expect(live(row(label))).toBe(false);
    }
  });
});

describe('KeybindingsTab MIDI', () => {
  it('names the connected controllers and the last press, and arms the one Learn that was clicked', async () => {
    const { getByText, getAllByText } = await renderTab();
    expect(getByText('Launchpad X connected.')).toBeTruthy();

    act(() => setMidiStatus(true, ['Launchpad X', 'nanoKEY2']));
    expect(getByText('Launchpad X, nanoKEY2 connected.')).toBeTruthy();

    act(() => setMidiLastPress('control', 104));
    expect(getByText("Launchpad X, nanoKEY2 connected · last CC 104, can't be bound.")).toBeTruthy();

    fireEvent.click(getAllByText('Learn')[0]);
    expect(readMidiLearn().learnTarget).toBe('muteKey');
    expect(getAllByText('Press a pad…')).toHaveLength(1);
  });
});
