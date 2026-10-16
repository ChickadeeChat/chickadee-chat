// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { KeybindRow, CAPTURE_IDLE_MS } from './KeybindRow';

describe('KeybindRow capture idle timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('stops capturing after the idle timeout without changing the binding', () => {
    const onChange = vi.fn();
    const { getByText } = render(<KeybindRow value="F1" onChange={onChange} />);
    fireEvent.click(getByText('F1'));
    expect(getByText('Press keys…')).not.toBeNull();

    act(() => vi.advanceTimersByTime(CAPTURE_IDLE_MS));
    expect(getByText('F1')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('restarts the timeout on a lone modifier keydown', () => {
    const { getByText } = render(<KeybindRow value="F1" onChange={vi.fn()} />);
    fireEvent.click(getByText('F1'));

    act(() => vi.advanceTimersByTime(CAPTURE_IDLE_MS - 1000));
    fireEvent.keyDown(getByText('Press keys…'), { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    act(() => vi.advanceTimersByTime(CAPTURE_IDLE_MS - 1000));
    expect(getByText('Press keys…')).not.toBeNull();

    act(() => vi.advanceTimersByTime(1000));
    expect(getByText('F1')).not.toBeNull();
  });
});
