// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useControlBarMenus } from './useControlBarMenus';

const rect = {} as DOMRect;

afterEach(cleanup);

describe('useControlBarMenus', () => {
  it('starts with no menu open', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    expect(result.current.open).toBeNull();
  });

  it('opening a menu records it with its anchor', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    act(() => result.current.openMenu('input', rect));
    expect(result.current.open?.menu).toBe('input');
    expect(result.current.open?.anchor).toBe(rect);
  });

  it('opening another menu replaces the open one', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    act(() => result.current.openMenu('input', rect));
    act(() => result.current.openMenu('output', rect));
    expect(result.current.open?.menu).toBe('output');
  });

  it('close closes the open menu', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    act(() => result.current.openMenu('input', rect));
    act(() => result.current.close());
    expect(result.current.open).toBeNull();
  });

  it('leaving the room closes the open menu', () => {
    const { result, rerender } = renderHook(({ inRoom }) => useControlBarMenus(inRoom), {
      initialProps: { inRoom: true },
    });
    act(() => result.current.openMenu('output', rect));
    rerender({ inRoom: false });
    expect(result.current.open).toBeNull();
  });

  it('entering a room closes the open menu, since the anchors move', () => {
    const { result, rerender } = renderHook(({ inRoom }) => useControlBarMenus(inRoom), {
      initialProps: { inRoom: false },
    });
    act(() => result.current.openMenu('input', rect));
    rerender({ inRoom: true });
    expect(result.current.open).toBeNull();
  });

  // The open menu reserves Escape from the shell, so nothing else would take it.
  it('Escape closes the open menu', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    act(() => result.current.openMenu('video', rect));
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(result.current.open).toBeNull();
  });

  it('closeMenu leaves a menu opened since', () => {
    const { result } = renderHook(() => useControlBarMenus(true));
    act(() => result.current.openMenu('reaction', rect));
    act(() => result.current.openMenu('input', rect));
    act(() => result.current.closeMenu('reaction'));
    expect(result.current.open?.menu).toBe('input');
  });

  describe('reaction popover auto-close', () => {
    afterEach(() => vi.useRealTimers());

    it('closes after the 3s default grace', () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useControlBarMenus(true));
      act(() => result.current.openMenu('reaction', rect));
      act(() => result.current.startReactionCloseTimeout());
      act(() => vi.advanceTimersByTime(2999));
      expect(result.current.open?.menu).toBe('reaction');
      act(() => vi.advanceTimersByTime(1));
      expect(result.current.open).toBeNull();
    });

    it('cancelReactionCloseTimeout keeps it open', () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useControlBarMenus(true));
      act(() => result.current.openMenu('reaction', rect));
      act(() => result.current.startReactionCloseTimeout());
      act(() => result.current.cancelReactionCloseTimeout());
      act(() => vi.advanceTimersByTime(5000));
      expect(result.current.open?.menu).toBe('reaction');
    });

    it('never closes a menu opened since', () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useControlBarMenus(true));
      act(() => result.current.openMenu('reaction', rect));
      act(() => result.current.startReactionCloseTimeout());
      act(() => result.current.openMenu('input', rect));
      act(() => vi.advanceTimersByTime(3000));
      expect(result.current.open?.menu).toBe('input');
    });

    it('hovering the popover shortens the next grace to 1s', () => {
      vi.useFakeTimers();
      const { result } = renderHook(() => useControlBarMenus(true));
      act(() => result.current.openMenu('reaction', rect));
      act(() => result.current.handleReactionPopoverEnter());
      act(() => result.current.startReactionCloseTimeout());
      act(() => vi.advanceTimersByTime(1000));
      expect(result.current.open).toBeNull();
    });
  });
});
