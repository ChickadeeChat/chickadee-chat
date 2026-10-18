// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { STATUS_FLASH_MS, useChangeFlash } from './useChangeFlash';

describe('useChangeFlash', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is false for the value it mounted with', () => {
    const { result } = renderHook(({ v }) => useChangeFlash(v), { initialProps: { v: 'a' } });
    expect(result.current).toBe(false);
  });

  it('is true right after a change and false once the window passes', () => {
    const { result, rerender } = renderHook(({ v }) => useChangeFlash(v), { initialProps: { v: 'a' } });
    rerender({ v: 'b' });
    expect(result.current).toBe(true);
    vi.advanceTimersByTime(STATUS_FLASH_MS);
    rerender({ v: 'b' });
    expect(result.current).toBe(false);
  });

  it('restarts the window on a second change', () => {
    const { result, rerender } = renderHook(({ v }) => useChangeFlash(v), { initialProps: { v: 'a' } });
    rerender({ v: 'b' });
    vi.advanceTimersByTime(STATUS_FLASH_MS - 1000);
    rerender({ v: 'c' });
    vi.advanceTimersByTime(STATUS_FLASH_MS - 1000);
    rerender({ v: 'c' });
    expect(result.current).toBe(true);
  });

  it('flashes when changing back to the mount value', () => {
    const { result, rerender } = renderHook(({ v }) => useChangeFlash(v), { initialProps: { v: 'a' } });
    rerender({ v: 'b' });
    vi.advanceTimersByTime(STATUS_FLASH_MS);
    rerender({ v: 'a' });
    expect(result.current).toBe(true);
  });
});
