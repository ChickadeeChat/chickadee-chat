// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArmThenConfirm } from './useArmThenConfirm';

describe('useArmThenConfirm', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('first press arms without confirming', () => {
    const confirm = vi.fn();
    const { result } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(confirm));
    expect(result.current.armed).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('second press within ms confirms once and disarms', () => {
    const confirm = vi.fn();
    const { result } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(confirm));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    act(() => result.current.press(confirm));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.current.armed).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a press within 500 ms of arming is ignored', () => {
    const confirm = vi.fn();
    const { result } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(confirm));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => result.current.press(confirm));
    expect(result.current.armed).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    act(() => result.current.press(confirm));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('bind exposes data-armed only while armed, and onBlur disarms', () => {
    const { result } = renderHook(() => useArmThenConfirm(1000));
    expect(result.current.bind(vi.fn())['data-armed']).toBeUndefined();
    act(() => result.current.bind(vi.fn()).onClick());
    expect(result.current.bind(vi.fn())['data-armed']).toBe(true);
    expect(result.current.bind(vi.fn()).style).toEqual({ '--arm-ms': '1000ms' });
    act(() => result.current.bind(vi.fn()).onBlur());
    expect(result.current.armed).toBe(false);
    expect(result.current.bind(vi.fn())['data-armed']).toBeUndefined();
  });

  it('disarms by itself after ms and the next press arms again', () => {
    const confirm = vi.fn();
    const { result } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(confirm));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.armed).toBe(false);
    act(() => result.current.press(confirm));
    expect(result.current.armed).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('disarm cancels', () => {
    const { result } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(vi.fn()));
    act(() => result.current.disarm());
    expect(result.current.armed).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmount while armed leaves no pending timer', () => {
    const { result, unmount } = renderHook(() => useArmThenConfirm(1000));
    act(() => result.current.press(vi.fn()));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
