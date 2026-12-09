// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { describe, it, expect, afterEach, beforeAll, beforeEach } from 'vitest';
import type { SoundboardStorageStats } from '@chickadee/shared';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { SoundboardTab } from './SoundboardTab';
import { JumpContext } from './settingsJump';

/**
 * The sounds manager's trigger rows (its Positions view): what each row
 * writes and shows, driven through the tab so every level that threads a binding
 * counts.
 */

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
      storage: { stats: () => new Promise<SoundboardStorageStats>(() => {}) },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

beforeEach(() => {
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
  const view = render(
    <JumpContext.Provider
      value={{ target: { tab: 'soundboard', section: 'section-soundboard-positions', seq: 1 }, jumpTo: () => {} }}
    >
      <SoundboardTab />
    </JumpContext.Provider>,
  );
  await act(async () => {});
  const rows = [...view.container.querySelectorAll<HTMLElement>('[data-position]')];
  expect(rows).toHaveLength(SOUNDBOARD_POSITION_COUNT);
  return {
    ...view,
    position: (n: number): HTMLElement => rows[n - 1]!,
    group: view.container.querySelector<HTMLElement>('.soundboard-positions__group')!,
  };
}

/** The row's button titled or labelled `name`. */
const button = (row: HTMLElement, name: string): HTMLButtonElement =>
  [...row.querySelectorAll('button')].find((b) => b.title === name || b.getAttribute('aria-label') === name)!;

describe('SoundboardTab trigger rows', () => {
  it('binds a key to a position past the end of the stored list', async () => {
    const { position } = await renderTab();
    const rebind = position(21).querySelector('.rebind') as HTMLButtonElement;

    fireEvent.click(rebind);
    fireEvent.keyDown(rebind, { code: 'F5', key: 'F5' });
    const stored = readSetting('soundboardHotkeys');
    expect(stored).toHaveLength(SOUNDBOARD_POSITION_COUNT);
    expect(stored[20]).toBe('F5');
  });

  it("clears a position's pad, and a group's key and pad", async () => {
    writeSettings({ soundboardMidiNotes: [null, null, null, 60], soundboardGroupHotkeys: { g1: 'F2' }, soundboardGroupMidiNotes: { g1: 61 } });
    const { position, group } = await renderTab();

    fireEvent.click(button(position(4), 'Clear the MIDI note for position 4'));
    expect(readSetting('soundboardMidiNotes')[3]).toBeNull();
    fireEvent.click(button(group, 'Clear Drums keybind'));
    expect(readSetting('soundboardGroupHotkeys')).toEqual({ g1: '' });
    fireEvent.click(button(group, 'Clear the MIDI note for "Drums"'));
    expect(readSetting('soundboardGroupMidiNotes')).toEqual({ g1: null });
  });

  it('warns about a shared key and a shared note on both rows', async () => {
    writeSettings({
      soundboardHotkeys: ['F1'],
      soundboardGroupHotkeys: { g1: 'F1' },
      soundboardMidiNotes: [60],
      soundboardGroupMidiNotes: { g1: 60 },
    });
    const { position, group } = await renderTab();

    for (const row of [position(1), group]) {
      expect(row.querySelectorAll('.keybind-row__conflict')).toHaveLength(2);
    }
  });

  it('greys every position and group, key and pad alike, while custom sounds are off', async () => {
    writeSettings({
      soundboardCustomEnabled: false,
      soundboardHotkeys: ['F1'],
      soundboardMidiNotes: [60],
      soundboardGroupHotkeys: { g1: 'F2' },
      soundboardGroupMidiNotes: { g1: 61 },
    });
    const { position, group } = await renderTab();

    for (const row of [position(1), position(25), group]) {
      expect([...row.querySelectorAll('button')].map((b) => b.disabled)).not.toContain(false);
    }
  });
});
