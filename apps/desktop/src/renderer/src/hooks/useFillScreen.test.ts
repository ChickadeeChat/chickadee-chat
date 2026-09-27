// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useFillScreen } from './useFillScreen';

function setup(initial: { active: boolean; escapeReserved?: boolean }) {
  return renderHook(
    (props: { active: boolean; escapeReserved: boolean }) => useFillScreen(props),
    { initialProps: { escapeReserved: false, ...initial } },
  );
}

describe('useFillScreen', () => {
  it('starts inactive', () => {
    const { result } = setup({ active: true });
    expect(result.current.fillScreen).toBe(false);
  });

  it('toggling twice enters and exits fill screen', () => {
    const { result } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(true);
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(false);
  });

  it('losing the active precondition forces fill screen off', () => {
    const { result, rerender } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    expect(result.current.fillScreen).toBe(true);
    rerender({ active: false, escapeReserved: false });
    expect(result.current.fillScreen).toBe(false);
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

  it('leaves Escape and F to an overlay that reserves them', () => {
    const { result, rerender } = setup({ active: true });
    act(() => result.current.toggleFillScreen());
    rerender({ active: true, escapeReserved: true });

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(result.current.fillScreen).toBe(true);

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' })));
    expect(result.current.fillScreen).toBe(true);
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
