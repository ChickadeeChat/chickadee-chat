// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { SoundboardAppearancePicker } from './SoundboardAppearancePicker';

/** A commit persists the manifest and re-broadcasts it space-wide, so a pick is a draft until close. */
const setup = (current: string | null = null) => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <SoundboardAppearancePicker
      heading="Color for Rimshot"
      color={{ current, onPick }}
      onClose={onClose}
    />,
  );
  const backdrop = view.container.querySelector('.backdrop')!;
  const panel = view.container.querySelector('.soundboard-appearance-picker')!;
  const pick = (hex: string): void => {
    fireEvent.click(view.container.querySelector(`[aria-label="Use color ${hex}"]`)!);
  };
  return { onPick, onClose, pick, backdrop, panel };
};

/** By label, not position: the panel holds several buttons. */
const buttonByText = (panel: Element, text: string): Element =>
  [...panel.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const doneButton = (panel: Element): Element => buttonByText(panel, 'Done');

describe('SoundboardAppearancePicker color', () => {
  it('a swatch click is a draft: the picker stays open, and Done commits it once', () => {
    const { onPick, onClose, panel } = setup();
    fireEvent.click(document.querySelector('[aria-label="Use color #14a38f"]')!);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#14a38f');
  });

  it('does NOT commit while swatches are being picked', () => {
    const { onPick, onClose, pick } = setup();
    for (const hex of ['#14a38f', '#1f9ec9', '#3e76e8']) pick(hex);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('commits the drafted colour exactly ONCE, on close', () => {
    const { onPick, backdrop, pick } = setup();
    for (const hex of ['#14a38f', '#1f9ec9', '#3e76e8']) pick(hex);
    fireEvent.click(backdrop);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#3e76e8');
  });

  it('commits the draft via Done, the explicit way out', () => {
    const { onPick, panel, pick } = setup();
    pick('#d9488c');
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('#d9488c');
  });

  it('Done with nothing drafted just closes, writing nothing', () => {
    const { onPick, onClose, panel } = setup('#8b5cf6');
    fireEvent.click(doneButton(panel));
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('commits the draft on Escape too, without letting it reach SettingsModal', () => {
    const { onPick, panel, pick } = setup();
    pick('#d9488c');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    panel.dispatchEvent(escape);
    expect(onPick).toHaveBeenCalledWith('#d9488c');
  });

  it('commits nothing when closed without touching the native picker', () => {
    const { onPick, onClose, backdrop } = setup('#8b5cf6');
    fireEvent.click(backdrop);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('commits nothing when the draft lands back on the current colour', () => {
    const { onPick, onClose, backdrop, pick } = setup('#3e76e8');
    pick('#14a38f');
    pick('#3e76e8');
    fireEvent.click(backdrop);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drafts a reset and commits it on close', () => {
    const { onPick, pick, panel, backdrop } = setup('#8b5cf6');
    pick('#14a38f');
    fireEvent.click(panel.querySelector<HTMLButtonElement>('[aria-label="Reset color to default"]')!);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(backdrop);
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
    expect(container.querySelector('.color-picker')).toBeNull();
    expect(container.textContent).toContain('Tile colors are set per position.');
  });
});
