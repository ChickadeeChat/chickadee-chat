// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { resetMicLevel, setMicAnalyser } from '../../lib/micLevel';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';

afterEach(() => {
  resetMicLevel();
  vi.useRealTimers();
});

describe('UnifiedSensitivitySlider', () => {
  it('fills the track to the value with the meter inside it and three markers', () => {
    const { container } = render(<UnifiedSensitivitySlider value={25} onChange={() => {}} />);

    expect(container.querySelector('.unified-sensitivity-slider__meter .mic-meter__fill')).not.toBeNull();
    const track = container.querySelector('.settings-slider-container') as HTMLDivElement;
    expect(track.style.getPropertyValue('--fill')).toBe('25%');
    expect(container.querySelectorAll('.settings-slider-tick').length).toBe(3);
  });

  // The fill is driven by lib/micLevel and keeps its own class through every
  // analyser change: a writer that replaced className once left it wrong for good.
  it('keeps its fill class with no analyser, then drives level and clipping once one arrives', () => {
    vi.useFakeTimers();
    const { container } = render(<UnifiedSensitivitySlider value={25} onChange={() => {}} />);
    const fill = container.querySelector('.mic-meter__fill') as HTMLDivElement;
    expect(fill.style.transform).toBe('translateX(-100%)');

    const node = { fftSize: 8, getByteTimeDomainData: (o: Uint8Array) => o.fill(255) } as unknown as AnalyserNode;
    act(() => setMicAnalyser(node));
    act(() => { vi.advanceTimersByTime(40); });
    expect(fill.className).toContain('mic-meter__fill');
    expect(fill.classList.contains('mic-meter__fill--clipping')).toBe(true);
    expect(fill.style.transform).not.toBe('translateX(-100%)');

    act(() => setMicAnalyser(null));
    expect(fill.className).toContain('mic-meter__fill');
    expect(fill.style.transform).toBe('translateX(-100%)');
  });

  it('moves the track fill when the value changes', () => {
    const { container, rerender } = render(<UnifiedSensitivitySlider value={30} onChange={() => {}} />);

    const track = container.querySelector('.settings-slider-container') as HTMLDivElement;
    expect(track.style.getPropertyValue('--fill')).toBe('30%');

    rerender(<UnifiedSensitivitySlider value={65} onChange={() => {}} />);
    expect(track.style.getPropertyValue('--fill')).toBe('65%');
  });

  it('calls onChange with new value on user input and snaps near markers', () => {
    const onChange = vi.fn();
    const { container } = render(<UnifiedSensitivitySlider value={20} onChange={onChange} />);

    const input = container.querySelector('input[type="range"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    // Change to 51 -> should magnetically snap to 50 (marker at 50, snapThreshold 1.5)
    fireEvent.change(input, { target: { value: '51' } });
    expect(onChange).toHaveBeenCalledWith(50);

    // Change to 75 -> not near marker [0, 50, 100]
    fireEvent.change(input, { target: { value: '75' } });
    expect(onChange).toHaveBeenCalledWith(75);
  });
});
