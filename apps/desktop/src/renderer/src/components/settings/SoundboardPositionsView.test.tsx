// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { writeSettings } from '../../lib/settings';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { SoundboardPositionsView } from './SoundboardPositionsView';

const clip = { hash: 'h1', name: 'Rimshot', groupId: 'g1', shared: true, durationMs: 1000, sizeBytes: 0 };

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      listLibrary: () => Promise.resolve({ clips: [clip], groups: [{ id: 'g1', name: 'Drums' }] }),
      onLibraryChanged: () => () => {},
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(cleanup);

async function renderView() {
  const view = render(
    <SoundboardPositionsView positionColors={null} onEditPositionColor={vi.fn()} disabled={false} />,
  );
  await act(async () => {});
  return view;
}

describe('SoundboardPositionsView', () => {
  it('draws every position and one row per group, with the active clip in its position', async () => {
    const { container } = await renderView();

    const rows = [...container.querySelectorAll<HTMLElement>('[data-position]')];
    expect(rows.map((r) => r.dataset.position)).toEqual(
      Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => String(i + 1)),
    );
    expect(rows[0]!.textContent).toContain('Rimshot');
    expect(rows[1]!.textContent).toContain('Empty');
    expect(container.querySelectorAll('.soundboard-positions__group')).toHaveLength(1);
  });

  // The Keybindings tab no longer edits these; a silent pair here leaves a pad
  // that never fires with nothing to say why.
  it('warns on every position and group sharing a MIDI note', async () => {
    const midiNotes = Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, i) => (i < 2 ? 60 : null));
    writeSettings({ midiEnabled: true, soundboardMidiNotes: midiNotes, soundboardGroupMidiNotes: { g1: 60 } });

    const { container } = await renderView();

    const warned = (row: Element | undefined) => row?.querySelector('.keybind-row__conflict')?.textContent ?? null;
    const positions = [...container.querySelectorAll('[data-position]')].map(warned);
    expect(positions.slice(0, 3).map((w) => w !== null)).toEqual([true, true, false]);
    expect(warned(container.querySelector('.soundboard-positions__group')!)).toMatch(/note/);
  });
});
