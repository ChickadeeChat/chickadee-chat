// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { Profiler } from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import type { SoundboardStorageStats } from '@chickadee/shared';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { SoundboardTab } from './SoundboardTab';
import { SoundboardPositionsView } from './SoundboardPositionsView';
import { addFiles, createGroup, renameClip } from '../../lib/soundboardLibrary';

const clip = (hash: string, groupId: string, shared: boolean) => ({
  hash,
  name: `Clip ${hash}`,
  groupId,
  shared,
  durationMs: 1000,
  sizeBytes: 0,
});

const editMock = vi.fn(() => Promise.resolve({ ok: true }));

beforeAll(() => {
  window.chickadee = {
    soundboard: {
      edit: editMock,
      listLibrary: () =>
        Promise.resolve({
          clips: [clip('a1', 'g1', true), clip('a2', 'g1', false), clip('b1', 'g2', false)],
          groups: [
            { id: 'g1', name: 'Partly' },
            { id: 'g2', name: 'Idle' },
          ],
        }),
      onLibraryChanged: () => () => {},
      storage: { stats: () => new Promise<SoundboardStorageStats>(() => {}) },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const titleOf = (container: HTMLElement, label: string): string | null =>
  container.querySelector(`[aria-label="${label}"]`)?.getAttribute('title') ?? null;

describe('a group switch', () => {
  it('is titled for what a click does, in the manager and the Positions view', async () => {
    const tab = render(<SoundboardTab />);
    await act(async () => {});
    expect(titleOf(tab.container, 'Share Partly')).toBe('Retract "Partly"');
    expect(titleOf(tab.container, 'Share Idle')).toBe('Share "Idle"');
    cleanup();

    const view = render(<SoundboardPositionsView positionColors={null} onEditPositionColor={vi.fn()} disabled={false} />);
    await act(async () => {});
    expect(titleOf(view.container, 'Share Partly')).toBe('Retract "Partly"');
    expect(titleOf(view.container, 'Share Idle')).toBe('Share "Idle"');
  });
});

describe('a clip drag', () => {
  it('commits nothing in the manager while the pointer only moves', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    document.elementFromPoint = () => null;

    let commits = 0;
    const { container } = render(
      <Profiler id="tab" onRender={() => commits++}>
        <SoundboardTab />
      </Profiler>,
    );
    await act(async () => {});

    fireEvent.pointerDown(container.querySelector('[aria-label="Drag Clip a2"]')!, { button: 0, clientX: 5, clientY: 5 });
    await act(async () => {});
    commits = 0;

    for (let i = 1; i <= 4; i++) {
      await act(async () => {
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 5 + i * 10, clientY: 5 + i * 10 }));
        frames.splice(0).forEach((cb) => cb(0));
      });
    }

    expect(commits).toBe(0);
  });
});

describe('catalog messages', () => {
  const groupEl = (container: HTMLElement, id: string): Element => container.querySelector(`[data-soundboard-group-row="${id}"]`)!;

  it('shows an import error inside the target group, one line per file', async () => {
    window.chickadee.soundboard.addFiles = vi.fn(() => Promise.resolve({ errors: ['a.wav: bad', 'b.wav: bad'], capped: 0 }));
    const { container } = render(<SoundboardTab />);
    await act(async () => {});
    await act(async () => addFiles('g2'));

    const message = groupEl(container, 'g2').querySelector('.soundboard-manager__row-message')!;
    expect([...message.querySelectorAll('.soundboard-manager__row-message-lines > span')].map((s) => s.textContent)).toEqual([
      'a.wav: bad',
      'b.wav: bad',
    ]);
    expect(groupEl(container, 'g1').querySelector('.soundboard-manager__row-message')).toBeNull();
    fireEvent.click(message.querySelector('[aria-label="Dismiss"]')!);
    expect(container.querySelector('.soundboard-manager__row-message')).toBeNull();
  });

  it('shows a clip notice right after its row, and a group-less one in the header', async () => {
    editMock.mockResolvedValue({ ok: false, error: 'invalid' } as never);
    const { container } = render(<SoundboardTab />);
    await act(async () => {});

    await act(async () => renameClip('b1', ''));
    const row = container.querySelector('[aria-label="Drag Clip b1"]')!.closest('[data-soundboard-hash]')!;
    expect(row.nextElementSibling?.classList.contains('soundboard-manager__row-message')).toBe(true);
    expect(container.querySelector('.soundboard-manager__notice')).toBeNull();

    await act(async () => createGroup(' '));
    expect(container.querySelector('.soundboard-manager__notice')?.textContent).toBe('Enter a group name.');
    editMock.mockResolvedValue({ ok: true });
  });
});

describe('a group appearance edit', () => {
  it('opens from the group menu and sends one edit naming every clip in the group', async () => {
    const { container } = render(<SoundboardTab />);
    await act(async () => {});
    fireEvent.click(container.querySelector('[aria-label="More actions for Partly"]')!);
    const item = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Icon and color…')!;
    fireEvent.click(item);
    const picker = document.querySelector('.soundboard-appearance-picker')!;
    expect(picker.querySelector('.dialog-title')!.textContent).toBe('All 2 sounds in “Partly”');
    const icon = picker.querySelector('.icon-grid__item:not(.icon-grid__item--none)')!;
    fireEvent.click(icon);
    expect(editMock).not.toHaveBeenCalled();
    fireEvent.click([...picker.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Done')!);
    expect(editMock).toHaveBeenCalledTimes(1);
    expect(editMock).toHaveBeenCalledWith(expect.objectContaining({ type: 'set-clip-icon', hashes: ['a1', 'a2'] }));
  });
});
