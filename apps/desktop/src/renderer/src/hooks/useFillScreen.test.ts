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
    act(() => vi.advanceTimersByTime(2999));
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
});
