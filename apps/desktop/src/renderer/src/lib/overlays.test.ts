// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

const { setOverlayWidth } = vi.hoisted(() => ({ setOverlayWidth: vi.fn() }));
vi.mock('./panelLayout', () => ({ setOverlayWidth }));

import { DOCK_MODAL, DOCK_SETTINGS, overlayOpen, useOverlay, useOverlayOpen } from './overlays';

const escape = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));

afterEach(() => {
  cleanup();
  setOverlayWidth.mockClear();
});

describe('overlay stack', () => {
  it('reserves the keys while any entry is mounted', () => {
    expect(overlayOpen()).toBe(false);
    const first = renderHook(() => useOverlay());
    const second = renderHook(() => useOverlay());
    first.unmount();
    expect(overlayOpen()).toBe(true);
    second.unmount();
    expect(overlayOpen()).toBe(false);
  });

  it('useOverlayOpen follows the stack', () => {
    const open = renderHook(() => useOverlayOpen());
    expect(open.result.current).toBe(false);
    const entry = renderHook(() => useOverlay());
    open.rerender();
    expect(open.result.current).toBe(true);
    entry.unmount();
    open.rerender();
    expect(open.result.current).toBe(false);
  });

  it('Escape closes only the top entry', () => {
    const bottom = vi.fn();
    const top = vi.fn();
    renderHook(() => useOverlay({ onClose: bottom }));
    renderHook(() => useOverlay({ onClose: top }));
    escape();
    expect(top).toHaveBeenCalledTimes(1);
    expect(bottom).not.toHaveBeenCalled();
  });

  it('keeps its place when the owner re-renders with a new onClose', () => {
    const bottom = vi.fn();
    const top = vi.fn();
    const lower = renderHook(({ onClose }) => useOverlay({ onClose }), { initialProps: { onClose: bottom } });
    renderHook(() => useOverlay({ onClose: top }));
    const next = vi.fn();
    lower.rerender({ onClose: next });
    escape();
    expect(top).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  it('an entry without onClose reserves the keys but ignores Escape', () => {
    const below = vi.fn();
    renderHook(() => useOverlay({ onClose: below }));
    renderHook(() => useOverlay());
    escape();
    expect(overlayOpen()).toBe(true);
    expect(below).not.toHaveBeenCalled();
  });

  it('an inactive entry neither reserves nor counts', () => {
    const onClose = vi.fn();
    const entry = renderHook(({ active }) => useOverlay({ active, onClose, dockWidth: DOCK_SETTINGS }), {
      initialProps: { active: false },
    });
    expect(overlayOpen()).toBe(false);
    expect(setOverlayWidth).not.toHaveBeenCalled();
    escape();
    expect(onClose).not.toHaveBeenCalled();
    entry.rerender({ active: true });
    expect(overlayOpen()).toBe(true);
    expect(setOverlayWidth).toHaveBeenLastCalledWith(DOCK_SETTINGS);
  });

  it('docks at the widest entry and releases to 0 when empty', () => {
    const settings = renderHook(() => useOverlay({ dockWidth: DOCK_SETTINGS }));
    expect(setOverlayWidth).toHaveBeenLastCalledWith(DOCK_SETTINGS);
    const modal = renderHook(() => useOverlay({ dockWidth: DOCK_MODAL }));
    expect(setOverlayWidth).toHaveBeenLastCalledWith(DOCK_SETTINGS);
    settings.unmount();
    expect(setOverlayWidth).toHaveBeenLastCalledWith(DOCK_MODAL);
    modal.unmount();
    expect(setOverlayWidth).toHaveBeenLastCalledWith(0);
  });

  it('follows an entry whose own width changes', () => {
    const entry = renderHook(({ dockWidth }) => useOverlay({ dockWidth }), { initialProps: { dockWidth: DOCK_MODAL } });
    entry.rerender({ dockWidth: DOCK_SETTINGS });
    expect(setOverlayWidth).toHaveBeenLastCalledWith(DOCK_SETTINGS);
  });

  it('never sees an Escape a field stopped', () => {
    const onClose = vi.fn();
    renderHook(() => useOverlay({ onClose }));
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.addEventListener('keydown', (e) => e.stopPropagation());
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
    input.remove();
  });
});
