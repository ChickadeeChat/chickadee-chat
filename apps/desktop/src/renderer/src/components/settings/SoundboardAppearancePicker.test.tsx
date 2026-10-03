// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { SoundboardAppearancePicker } from './SoundboardAppearancePicker';
import { writeSetting } from '../../lib/settings';

/**
 * The invariant worth a test here is a NEGATIVE one: dragging the OS colour
 * wheel must not commit per event. A commit persists the manifest and
 * re-broadcasts it space-wide, so a regression here is invisible locally and
 * expensive for everyone else in the Space.
 */
const setup = (current: string | null = null) => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <SoundboardAppearancePicker
      heading="Color for Rimshot"
      color={{ current, selfColor: '#ff6700', onPick }}
      onClose={onClose}
    />,
  );
  const colorInput = view.container.querySelector('input[type="color"]')!;
  const backdrop = view.container.querySelector('.backdrop')!;
  const panel = view.container.querySelector('.soundboard-appearance-picker')!;
  return { onPick, onClose, colorInput, backdrop, panel };
};

/** By label, not position — the panel holds several buttons. */
const buttonByText = (panel: Element, text: string): Element =>
  [...panel.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const doneButton = (panel: Element): Element => buttonByText(panel, 'Done');

describe('SoundboardAppearancePicker color', () => {
  // ColorPicker's remembered palette is a module-level store, so a draft left
  // by one case would otherwise show up as a swatch in the next.
  beforeEach(() => writeSetting('customColors', []));

  it('a swatch click is a draft: the picker stays open, and Done commits it once', () => {
    const { onPick, onClose, panel } = setup();
    fireEvent.click(document.querySelector('[aria-label="Use color #14a38f"]')!);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#14a38f');
  });

  it('does NOT commit while the native picker is being dragged', () => {
    const { onPick, onClose, colorInput } = setup();
    for (const value of ['#111111', '#222222', '#333333']) {
      fireEvent.change(colorInput, { target: { value } });
    }
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('commits the drafted colour exactly ONCE, on close', () => {
    const { onPick, backdrop, colorInput } = setup();
    for (const value of ['#111111', '#222222', '#333333']) {
      fireEvent.change(colorInput, { target: { value } });
    }
    fireEvent.click(backdrop);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#333333');
  });

  it('commits the draft via Done, the explicit way out', () => {
    const { onPick, panel, colorInput } = setup();
    fireEvent.change(colorInput, { target: { value: '#abcdef' } });
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#abcdef');
  });

  it('Done with nothing drafted just closes, writing nothing', () => {
    const { onPick, onClose, panel } = setup('#8b5cf6');
    fireEvent.click(doneButton(panel));
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('commits the draft on Escape too, without letting it reach SettingsModal', () => {
    const { onPick, panel, colorInput } = setup();
    fireEvent.change(colorInput, { target: { value: '#abcdef' } });
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    panel.dispatchEvent(escape);
    expect(onPick).toHaveBeenCalledWith('#abcdef');
  });

  it('commits nothing when closed without touching the native picker', () => {
    const { onPick, onClose, backdrop } = setup('#8b5cf6');
    fireEvent.click(backdrop);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('commits nothing when the OS dialog is cancelled back to the current colour', () => {
    // Chromium reverts the input and fires with the original value, so the
    // draft lands back on `current` and closing must be a no-op write.
    const { onPick, onClose, backdrop, colorInput } = setup('#8b5cf6');
    fireEvent.change(colorInput, { target: { value: '#111111' } });
    fireEvent.change(colorInput, { target: { value: '#8b5cf6' } });
    fireEvent.click(backdrop);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('previews the draft in the add slot before it is committed', () => {
    const { colorInput, panel } = setup();
    expect(panel.querySelector('[aria-label="Pick a custom color"]')).not.toBeNull();
    fireEvent.change(colorInput, { target: { value: '#abcdef' } });
    expect(panel.querySelector('[aria-label="Custom color #abcdef"]')).not.toBeNull();
  });

  it('resets to default immediately, discarding any draft', () => {
    const { onPick, colorInput, panel } = setup('#8b5cf6');
    fireEvent.change(colorInput, { target: { value: '#abcdef' } });
    fireEvent.click(buttonByText(panel, 'Reset to default'));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it('renders no icon grid when color-only', () => {
    const { panel } = setup();
    expect(panel.querySelector('.icon-grid')).toBeNull();
  });
});

describe('SoundboardAppearancePicker icon', () => {
  it('picks an icon immediately without closing', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <SoundboardAppearancePicker heading="Appearance" icon={{ current: null, onPick }} onClose={onClose} />,
    );
    fireEvent.click(container.querySelector('[aria-label="No icon"]')!);
    expect(onPick).toHaveBeenCalledWith(null);
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[1]!);
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('icon-only renders no ColorPicker and shows the per-position hint', () => {
    const { container } = render(
      <SoundboardAppearancePicker heading="Appearance" icon={{ current: null, onPick: vi.fn() }} onClose={vi.fn()} />,
    );
    expect(container.querySelector('input[type="color"]')).toBeNull();
    expect(container.textContent).toContain('Tile colors are set per position.');
  });
});
