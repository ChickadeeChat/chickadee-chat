// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MIN_SOUNDBOARD_TRIM_MS, type SoundboardLibraryClip } from '@chickadee/shared';
import { SoundboardTrimEditor } from './SoundboardTrimEditor';

// jsdom has no Web Audio: no decode means no waveform, which the editor must survive.
vi.mock('../../lib/soundboardPlayer', () => ({
  decodeClip: vi.fn().mockResolvedValue(null),
  playClip: vi.fn(),
  previewingClipId: vi.fn(() => null),
  stopClipPreview: vi.fn(),
  subscribeClipPreview: vi.fn(() => () => {}),
}));

const HASH = 'a'.repeat(64);
const original = { hash: 'b'.repeat(64), durationMs: 10_000, sizeBytes: 120_000 };
const untrimmed: SoundboardLibraryClip = { ...original, hash: HASH, name: 'Air Horn', groupId: 'g', shared: true };
const trimmed: SoundboardLibraryClip = { ...untrimmed, durationMs: 5000, trim: { startMs: 1000, endMs: 6000, original } };

let trimClip: ReturnType<typeof vi.fn>;

beforeEach(() => {
  trimClip = vi.fn().mockResolvedValue({ ok: true });
  window.chickadee = { soundboard: { trimClip } } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(cleanup);

const setup = (clip: SoundboardLibraryClip) => {
  const onClose = vi.fn();
  const view = render(<SoundboardTrimEditor clip={clip} onClose={onClose} />);
  const field = (label: string) => view.getByLabelText(`${label} (seconds)`) as HTMLInputElement;
  const button = (text: string) =>
    [...view.container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
  return { onClose, view, field, button };
};

describe('SoundboardTrimEditor', () => {
  it('opens on the saved cut and cannot save it unchanged', () => {
    const { field, button } = setup(trimmed);
    expect(field('Start').value).toBe('1.00');
    expect(field('End').value).toBe('6.00');
    expect(button('Save').disabled).toBe(true);
  });

  it('cannot save or reset an untrimmed clip left at full length', () => {
    const { button } = setup(untrimmed);
    expect(button('Save').disabled).toBe(true);
    expect(button('Reset').disabled).toBe(true);
  });

  it('saves an edited end as exactly that range, then closes', async () => {
    const { field, button, onClose } = setup(untrimmed);
    fireEvent.change(field('End'), { target: { value: '6' } });
    await act(async () => {
      fireEvent.click(button('Save'));
    });
    expect(trimClip).toHaveBeenCalledWith(HASH, { startMs: 0, endMs: 6000 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Main treats the full range as a restore of the original, never a re-encode.
  it('sends the full range after Reset', async () => {
    const { button } = setup(trimmed);
    fireEvent.click(button('Reset'));
    await act(async () => {
      fireEvent.click(button('Save'));
    });
    expect(trimClip).toHaveBeenCalledWith(HASH, { startMs: 0, endMs: 10_000 });
  });

  it('keeps an edge at least the minimum length from the other', () => {
    const { field } = setup(untrimmed);
    fireEvent.change(field('End'), { target: { value: '0' } });
    fireEvent.blur(field('End'));
    expect(field('End').value).toBe((MIN_SOUNDBOARD_TRIM_MS / 1000).toFixed(2));
  });

  it('says why a save was refused and stays open', async () => {
    trimClip.mockResolvedValue({ ok: false, error: 'duplicate' });
    const { field, button, onClose, view } = setup(untrimmed);
    fireEvent.change(field('End'), { target: { value: '6' } });
    await act(async () => {
      fireEvent.click(button('Save'));
    });
    expect(view.getByText('That sound is already in your library.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Save').disabled).toBe(false);
  });

  it('closes on Escape without letting it reach SettingsModal', () => {
    const { view, onClose } = setup(untrimmed);
    const reachedWindow = vi.fn();
    window.addEventListener('keydown', reachedWindow);
    view.container
      .querySelector('.soundboard-trim')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    window.removeEventListener('keydown', reachedWindow);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(reachedWindow).not.toHaveBeenCalled();
  });
});
