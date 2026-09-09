// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useFillScreen } from './useFillScreen';

function setup(initial: { active: boolean; suppressHide?: boolean; escapeReserved?: boolean }) {
  return renderHook(
    (props: { active: boolean; suppressHide: boolean; escapeReserved: boolean }) => useFillScreen(props),
    { initialProps: { suppressHide: false, escapeReserved: false, ...initial } },
  );
}

function revealByPointer(y = window.innerHeight - 10): void {
  act(() => {
    window.dispatchEvent(new MouseEvent('mousemove', { clientY: y }));
    vi.advanceTimersByTime(20);
  });
}

describe('useFillScreen', () => {
  afterEach(() => vi.useRealTimers());

  it('starts inactive', () => {
    const { result } = setup({ active: true });
    expect(result.current.fillScreen).toBe(false);
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('toggling on shows the bar immediately (discoverability)', () => {
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(true);
    expect(result.current.controlBarVisible).toBe(true);
  });

  it('toggling off again exits fill screen', () => {
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(false);
  });

  it('losing the active precondition forces fill screen off', () => {
    const { result, rerender } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(true);
    rerender({ active: false, suppressHide: false, escapeReserved: false });
    expect(result.current.fillScreen).toBe(false);
  });

  it('auto-hides the bar after the idle grace once out of the reveal zone', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    expect(result.current.controlBarVisible).toBe(true);
    act(() => vi.advanceTimersByTime(1499));
    expect(result.current.controlBarVisible).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('suppressHide (an open ControlBar popover) keeps the bar visible past the grace', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true, suppressHide: true });
    act(() => result.current.toggleFillScreen());
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.controlBarVisible).toBe(true);
  });

  it('hovering the bar keeps it visible past the grace', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    act(() => result.current.onMouseEnterBar());
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.controlBarVisible).toBe(true);
  });

  it('a pointer that leaves the window releases the reveal hold', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    revealByPointer();
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.controlBarVisible).toBe(true);

    act(() => document.dispatchEvent(new MouseEvent('mouseleave')));
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('losing window focus releases the reveal hold', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    revealByPointer();
    act(() => result.current.onMouseEnterBar());
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.controlBarVisible).toBe(true);

    act(() => window.dispatchEvent(new Event('blur')));
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('a frame queued before the pointer left cannot re-reveal the bar', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    act(() => window.dispatchEvent(new MouseEvent('mousemove', { clientY: window.innerHeight - 10 })));
    act(() => document.dispatchEvent(new MouseEvent('mouseleave')));
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('leaving the bar re-arms the hide countdown', () => {
    vi.useFakeTimers();
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    act(() => result.current.onMouseEnterBar());
    act(() => vi.advanceTimersByTime(10000));
    act(() => result.current.onMouseLeaveBar());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.controlBarVisible).toBe(false);
  });

  it('toggles fill screen on F and F11 when active', () => {
    const { result } = setup({ active: true });
    expect(result.current.fillScreen).toBe(false);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' })));
    expect(result.current.fillScreen).toBe(true);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F11' })));
    expect(result.current.fillScreen).toBe(false);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F' })));
    expect(result.current.fillScreen).toBe(true);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(result.current.fillScreen).toBe(false);
  });

  it('does not toggle fill screen on F when target is text entry', () => {
    const { result } = setup({ active: true });
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' })));
    expect(result.current.fillScreen).toBe(false);

    document.body.removeChild(input);
  });
});
