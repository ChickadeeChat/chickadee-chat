// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { ColorPicker } from './ColorPicker';
import { readSetting, subscribeSetting, writeSetting } from '../lib/settings';
import { MAX_CUSTOM_COLORS } from '../lib/userColors';

/** jsdom has no chooser to open; this stands in for one. */
const showPicker = vi.fn();
HTMLInputElement.prototype.showPicker = showPicker;

/**
 * The invariants here are about WHEN a pick graduates into a saved swatch. The
 * OS chooser fires continuously while the wheel is dragged, so a mid-drag
 * promotion both writes settings per frame and makes the swatch jump.
 */
const setup = (value: string | null = null) => {
  const onPick = vi.fn();
  const view = render(<ColorPicker value={value} onPick={onPick} fallback="#ff6700" label="color" />);
  return { onPick, view, colorInput: view.container.querySelector('.accent-swatch--custom input')! };
};

/** A real double-click: the second click already counts 2 before dblclick fires. */
const doubleClick = (el: Element): void => {
  fireEvent.click(el, { detail: 1 });
  fireEvent.click(el, { detail: 2 });
  fireEvent.doubleClick(el, { detail: 2 });
};

/** The wheel moving fires `input`; `change` is the chooser CLOSING. Firing them
 *  apart is the whole point — `fireEvent.change` would conflate the two. */
const wheel = (input: Element, ...values: string[]): void => {
  for (const value of values) fireEvent.input(input, { target: { value } });
};
/** The chooser is a native modal, so the window coming back IS it closing. */
const closeChooser = (): void => {
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
};

/** What Chromium fires on every mouse-up INSIDE the chooser. Must not commit:
 *  a swatch per drag stroke fills the palette and unmounts the live input. */
const strokeEnd = (input: Element): void => {
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

describe('ColorPicker', () => {
  beforeEach(() => {
    writeSetting('customColors', []);
    showPicker.mockClear();
  });
  afterEach(cleanup);

  it('remembers nothing while the wheel is still being dragged', () => {
    const { colorInput } = setup();
    wheel(colorInput, '#111111');
    strokeEnd(colorInput);
    wheel(colorInput, '#222222');
    strokeEnd(colorInput);
    wheel(colorInput, '#333333');
    expect(readSetting('customColors')).toEqual([]);
  });

  it('holds the draft in the add slot, so it never moves when it graduates', () => {
    const { colorInput, view } = setup();
    wheel(colorInput, '#333333');
    expect(view.getByLabelText('Custom color #333333')).toBe(colorInput.parentElement);
    expect(view.queryByLabelText('Pick a custom color')).toBeNull();
  });

  it('remembers exactly the final color once the chooser closes', () => {
    const { colorInput, view } = setup();
    wheel(colorInput, '#111111', '#222222', '#333333');
    strokeEnd(colorInput);
    closeChooser();
    expect(readSetting('customColors')).toEqual(['#333333']);
    expect(view.getByLabelText('Pick a custom color')).toBeTruthy();
  });

  it('remembers a draft the chooser never reported closing, on unmount', () => {
    const { colorInput, view } = setup();
    wheel(colorInput, '#abcdef');
    view.unmount();
    expect(readSetting('customColors')).toEqual(['#abcdef']);
  });

  it('keeps each drag as its own swatch', () => {
    const { colorInput } = setup();
    wheel(colorInput, '#111111');
    closeChooser();
    wheel(colorInput, '#222222');
    closeChooser();
    expect(readSetting('customColors')).toEqual(['#111111', '#222222']);
  });

  it('hides the add slot at the cap, until a swatch is forgotten', () => {
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, i) => `#0000${i}${i}`);
    writeSetting('customColors', full);
    const { view } = setup();
    expect(view.queryByLabelText('Pick a custom color')).toBeNull();
    fireEvent.click(view.getByLabelText(`Forget the custom color ${full[0]}`));
    expect(view.getByLabelText('Pick a custom color')).toBeTruthy();
  });

  it('offers a remembered color as a one-click pick', () => {
    writeSetting('customColors', ['#abcdef']);
    const { onPick, view } = setup();
    fireEvent.click(view.getByLabelText('Use color #abcdef'));
    expect(onPick).toHaveBeenCalledWith('#abcdef');
  });

  it('forgets one entry without touching the rest', () => {
    writeSetting('customColors', ['#111111', '#222222']);
    const { view } = setup();
    fireEvent.click(view.getByLabelText('Forget the custom color #111111'));
    expect(readSetting('customColors')).toEqual(['#222222']);
  });

  it('resets to fallback when forgetting the active custom swatch', () => {
    writeSetting('customColors', ['#111111', '#222222']);
    const onPick = vi.fn();
    const view = render(
      <ColorPicker value="#222222" onPick={onPick} fallback="#ff6700" label="color" />,
    );
    fireEvent.click(view.getByLabelText('Forget the custom color #222222'));
    expect(readSetting('customColors')).toEqual(['#111111']);
    expect(onPick).toHaveBeenCalledWith('#ff6700');
  });

  it('falls back to SELF_COLOR if fallback equals the active swatch being forgotten', () => {
    writeSetting('customColors', ['#111111', '#222222']);
    const onPick = vi.fn();
    const view = render(
      <ColorPicker value="#222222" onPick={onPick} fallback="#222222" label="color" />,
    );
    fireEvent.click(view.getByLabelText('Forget the custom color #222222'));
    expect(readSetting('customColors')).toEqual(['#111111']);
    expect(onPick).toHaveBeenCalledWith('#ff6700');
  });

  it('does not linger as an unlisted swatch when deleting the active custom swatch at cap', () => {
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, i) => `#0000${i}${i}`);
    writeSetting('customColors', full);
    const activeColor = full[MAX_CUSTOM_COLORS - 1];
    const onPick = vi.fn();
    const view = render(
      <ColorPicker value={activeColor} onPick={onPick} fallback={activeColor} label="color" />,
    );
    fireEvent.click(view.getByLabelText(`Forget the custom color ${activeColor}`));
    expect(readSetting('customColors')).toEqual(full.slice(0, MAX_CUSTOM_COLORS - 1));
    expect(onPick).toHaveBeenCalledWith('#ff6700');
    expect(view.queryByLabelText(`Use custom color ${activeColor}`)).toBeNull();
    expect(view.queryByLabelText(`Use color ${activeColor}`)).toBeNull();
    expect(view.getByLabelText('Pick a custom color')).toBeTruthy();
  });

  it('shows a current color that is neither a preset nor remembered, where a new one lands', () => {
    writeSetting('customColors', ['#111111']);
    const { view } = setup('#abcdef');
    const row = view.getByLabelText('Use custom color #abcdef').parentElement!;
    // Last of the swatches, not the first: at the head it reads as one of the
    // remembered colors having changed.
    expect(row.lastElementChild).toBe(view.getByLabelText('Pick a custom color'));
    expect(row.children[1]).toBe(view.getByLabelText('Use custom color #abcdef'));
  });

  it('never restructures the add slot while it holds a draft', () => {
    // The OS chooser is anchored to this box. Removing the glyph text node or
    // dropping --custom (which flips the label out of flex) closed it on the
    // first click inside; attribute churn on the same nodes is fine.
    const { colorInput, view } = setup();
    const slot = view.getByLabelText('Pick a custom color');
    const nodes = [...slot.childNodes];
    wheel(colorInput, '#abcdef');
    expect(view.getByLabelText('Custom color #abcdef')).toBe(slot);
    expect([...slot.childNodes]).toEqual(nodes);
    expect(slot.classList.contains('accent-swatch--custom')).toBe(true);
  });

  it('ends the mix when anything outside the add slot is pressed', () => {
    // The chooser may never report closing; a press elsewhere would otherwise
    // strand the draft in the slot, leaving no way back to the + button.
    const { colorInput, view } = setup();
    wheel(colorInput, '#abcdef');
    fireEvent.pointerDown(view.getByLabelText('Use color #ff6700'));
    expect(readSetting('customColors')).toEqual(['#abcdef']);
    expect(view.getByLabelText('Pick a custom color')).toBeTruthy();
  });

  it('resumes the same draft when the add slot itself is pressed again', () => {
    const { colorInput, view } = setup();
    wheel(colorInput, '#abcdef');
    fireEvent.pointerDown(view.getByLabelText('Custom color #abcdef'));
    expect(readSetting('customColors')).toEqual([]);
  });

  it('remembers what Random rolls, as another swatch after the last', () => {
    writeSetting('customColors', ['#111111']);
    const onPick = vi.fn();
    const view = render(
      <ColorPicker value={null} onPick={onPick} fallback="#ff6700" label="color" random />,
    );
    fireEvent.click(view.getByLabelText(/random/i));
    const [rolled] = onPick.mock.calls[0];
    expect(readSetting('customColors')).toEqual(['#111111', rolled]);
  });

  it('cycles the 8th custom swatch when rolling Random at the cap', () => {
    const full = Array.from({ length: MAX_CUSTOM_COLORS }, (_, i) => `#0000${i}${i}`);
    writeSetting('customColors', full);
    const onPick = vi.fn();
    const view = render(
      <ColorPicker value={null} onPick={onPick} fallback="#ff6700" label="color" random />,
    );
    fireEvent.click(view.getByLabelText(/random/i));
    const [rolled] = onPick.mock.calls[0];
    const updated = readSetting('customColors');
    expect(updated.length).toBe(MAX_CUSTOM_COLORS);
    expect(updated[MAX_CUSTOM_COLORS - 1]).toBe(rolled);
    expect(updated.slice(0, MAX_CUSTOM_COLORS - 1)).toEqual(full.slice(0, MAX_CUSTOM_COLORS - 1));

    view.rerender(<ColorPicker value="#ff6700" onPick={onPick} fallback="#ff6700" label="color" random />);
    expect(view.getByLabelText(`Use color ${rolled}`)).toBeTruthy();
    expect(view.queryByLabelText(`Use custom color ${rolled}`)).toBeNull();
  });

  it('fires onReset when the reset action swatch is clicked', () => {
    const onPick = vi.fn();
    const onReset = vi.fn();
    const view = render(
      <ColorPicker value="#112233" onPick={onPick} onReset={onReset} fallback="#ff6700" label="accent color" />,
    );
    fireEvent.click(view.getByLabelText('Reset accent color to default'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('does not double up on the draft: the add slot is the only copy', () => {
    // The caller echoes the draft straight back as `value`, which used to light
    // up a SECOND swatch at the head of the row — the one seen jumping.
    const { colorInput, view } = setup();
    wheel(colorInput, '#abcdef');
    view.rerender(<ColorPicker value="#abcdef" onPick={vi.fn()} fallback="#ff6700" label="color" />);
    expect(view.queryByLabelText('Use custom color #abcdef')).toBeNull();
    expect(view.getByLabelText('Custom color #abcdef')).toBeTruthy();
  });

  describe('re-mixing a saved swatch', () => {
    it('opens the chooser once, from an input inside the swatch it recolors', () => {
      // Chromium reads the input's box without running layout, so an input
      // moved into place on open anchors the chooser wherever it last sat.
      writeSetting('customColors', ['#111111', '#222222']);
      const { view } = setup();
      const swatch = view.getByLabelText('Use color #222222');
      doubleClick(swatch);
      expect(showPicker).toHaveBeenCalledTimes(1);
      const input = showPicker.mock.contexts[0] as HTMLInputElement;
      expect(input.parentElement).toBe(swatch.parentElement);
      expect(input.value).toBe('#222222');
    });

    it('recolors the swatch in place, live, and saves over it once the chooser closes', () => {
      writeSetting('customColors', ['#111111', '#222222', '#333333']);
      const { onPick, view } = setup();
      const swatch = view.getByLabelText('Use color #222222');
      doubleClick(swatch);
      wheel(swatch.nextElementSibling!, '#444444', '#555555');
      expect(onPick).toHaveBeenLastCalledWith('#555555');
      // The same node, recolored: the box an open chooser anchors to holds still.
      expect(view.getByLabelText('Use color #555555')).toBe(swatch);
      expect(readSetting('customColors')).toEqual(['#111111', '#222222', '#333333']);
      closeChooser();
      expect(readSetting('customColors')).toEqual(['#111111', '#555555', '#333333']);
    });

    it('sends the live color to onDraft when one is given', () => {
      writeSetting('customColors', ['#222222']);
      const onPick = vi.fn();
      const onDraft = vi.fn();
      const view = render(
        <ColorPicker value={null} onPick={onPick} onDraft={onDraft} fallback="#ff6700" label="color" />,
      );
      const swatch = view.getByLabelText('Use color #222222');
      doubleClick(swatch);
      onPick.mockClear();
      wheel(swatch.nextElementSibling!, '#444444');
      closeChooser();
      expect(onDraft).toHaveBeenCalledWith('#444444');
      expect(onPick).not.toHaveBeenCalled();
    });

    it('does not double up on the draft: the recolored swatch is the only copy', () => {
      // The caller echoes the draft back as `value`, which is no saved color
      // until the chooser closes.
      writeSetting('customColors', ['#111111', '#222222']);
      const { onPick, view } = setup('#222222');
      const swatch = view.getByLabelText('Use color #222222');
      doubleClick(swatch);
      wheel(swatch.nextElementSibling!, '#444444');
      view.rerender(<ColorPicker value="#444444" onPick={onPick} fallback="#ff6700" label="color" />);
      expect(view.queryByLabelText('Use custom color #444444')).toBeNull();
      expect(view.getByLabelText('Use color #444444')).toBe(swatch);
    });

    it('writes nothing when the chooser closes on the color it opened with', () => {
      writeSetting('customColors', ['#111111', '#222222']);
      const { view } = setup();
      const swatch = view.getByLabelText('Use color #222222');
      doubleClick(swatch);
      wheel(swatch.nextElementSibling!, '#444444', '#222222');
      const written = vi.fn();
      const unsubscribe = subscribeSetting('customColors', written);
      closeChooser();
      unsubscribe();
      expect(written).not.toHaveBeenCalled();
    });

    it('ends on any press, the add slot included', () => {
      writeSetting('customColors', ['#111111']);
      const { view } = setup();
      const swatch = view.getByLabelText('Use color #111111');
      doubleClick(swatch);
      wheel(swatch.nextElementSibling!, '#444444');
      fireEvent.pointerDown(view.getByLabelText('Pick a custom color'));
      expect(readSetting('customColors')).toEqual(['#444444']);
    });
  });
});
