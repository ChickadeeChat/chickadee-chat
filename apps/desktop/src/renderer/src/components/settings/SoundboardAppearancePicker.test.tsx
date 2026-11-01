// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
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
  it('a mixed group (current undefined): Reset then Done commits a reset', () => {
    const onPick = vi.fn();
    const view = render(
      <SoundboardAppearancePicker heading="All 2 sounds" color={{ current: undefined, onPick }} onClose={vi.fn()} />,
    );
    const panel = view.container.querySelector('.soundboard-appearance-picker')!;
    fireEvent.click(panel.querySelector('[aria-label="Reset color to default"]')!);
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledWith(null);
    cleanup();
  });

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

  it('commits the drafted colour exactly ONCE, on Done', () => {
    const { onPick, panel, pick } = setup();
    for (const hex of ['#14a38f', '#1f9ec9', '#3e76e8']) pick(hex);
    fireEvent.click(doneButton(panel));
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

  it('Escape discards the draft and closes', () => {
    const { onPick, onClose, panel, pick } = setup();
    pick('#d9488c');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    panel.dispatchEvent(escape);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Cancel and the backdrop discard the draft and close', () => {
    for (const leave of ['cancel', 'backdrop'] as const) {
      const { onPick, onClose, panel, backdrop, pick } = setup();
      pick('#d9488c');
      fireEvent.click(leave === 'cancel' ? buttonByText(panel, 'Cancel') : backdrop);
      expect(onPick).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it('commits nothing when the draft lands back on the current colour', () => {
    const { onPick, onClose, panel, pick } = setup('#3e76e8');
    pick('#14a38f');
    pick('#3e76e8');
    fireEvent.click(doneButton(panel));
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drafts a reset and commits it on Done', () => {
    const { onPick, pick, panel } = setup('#8b5cf6');
    pick('#14a38f');
    fireEvent.click(panel.querySelector<HTMLButtonElement>('[aria-label="Reset color to default"]')!);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(doneButton(panel));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it('renders no icon grid when color-only', () => {
    const { panel } = setup();
    expect(panel.querySelector('.icon-grid')).toBeNull();
  });
});

describe('SoundboardAppearancePicker icon', () => {
  it('drafts icon picks and commits the last one once, on Done', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <SoundboardAppearancePicker heading="Appearance" icon={{ current: null, onPick }} onClose={onClose} />,
    );
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[1]!);
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[2]!);
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(doneButton(container));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('commits an icon and a color once each on Done', () => {
    const iconPick = vi.fn();
    const colorPick = vi.fn();
    const { container } = render(
      <SoundboardAppearancePicker
        heading="Appearance"
        icon={{ current: null, onPick: iconPick }}
        color={{ current: null, onPick: colorPick }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[1]!);
    fireEvent.click(container.querySelector('[aria-label="Use color #14a38f"]')!);
    fireEvent.click(doneButton(container));
    expect(iconPick).toHaveBeenCalledTimes(1);
    expect(colorPick).toHaveBeenCalledTimes(1);
    expect(colorPick).toHaveBeenCalledWith('#14a38f');
    cleanup();
  });

  it('Escape discards icon and color drafts and only closes', () => {
    const iconPick = vi.fn();
    const colorPick = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <SoundboardAppearancePicker
        heading="Appearance"
        icon={{ current: null, onPick: iconPick }}
        color={{ current: null, onPick: colorPick }}
        onClose={onClose}
      />,
    );
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[1]!);
    fireEvent.click(container.querySelector('[aria-label="Use color #14a38f"]')!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(iconPick).not.toHaveBeenCalled();
    expect(colorPick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('icon-only renders no ColorPicker and shows the per-position hint', () => {
    const { container } = render(
      <SoundboardAppearancePicker heading="Appearance" icon={{ current: null, onPick: vi.fn() }} onClose={vi.fn()} />,
    );
    expect(container.querySelector('.color-picker')).toBeNull();
    expect(container.textContent).toContain('Tile colors are set per position.');
    cleanup();
  });

  it('the jump to Positions commits the icon draft before it leaves', () => {
    const order: string[] = [];
    const { container } = render(
      <SoundboardAppearancePicker
        heading="Appearance"
        icon={{ current: null, onPick: () => order.push('pick') }}
        onShowPositions={() => order.push('jump')}
        onClose={() => order.push('close')}
      />,
    );
    fireEvent.click(container.querySelectorAll('.icon-grid__item')[1]!);
    fireEvent.click(buttonByText(container, 'Set colors per position'));
    expect(order).toEqual(['pick', 'close', 'jump']);
  });
});
