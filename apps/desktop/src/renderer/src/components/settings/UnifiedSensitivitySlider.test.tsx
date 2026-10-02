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
  it('renders the track at the value with a moving needle and three markers', () => {
    const { container } = render(<UnifiedSensitivitySlider value={25} onChange={() => {}} />);

    expect(container.querySelector('.unified-sensitivity-slider__fill')).not.toBeNull();
    const track = container.querySelector('.unified-sensitivity-slider__track') as HTMLDivElement;
    expect(track.style.background).toContain('var(--orange) 25%');

    // 1 moving needle + 3 static markers = 4 ticks
    expect(container.querySelectorAll('.settings-slider-tick').length).toBe(4);
  });

  // The fill is driven by lib/micLevel and keeps its own class through every
  // analyser change: a writer that replaced className once left it wrong for good.
  it('keeps its fill class with no analyser, then drives width and clipping once one arrives', () => {
    vi.useFakeTimers();
    const { container } = render(<UnifiedSensitivitySlider value={25} onChange={() => {}} />);
    const fill = container.querySelector('.unified-sensitivity-slider__fill') as HTMLDivElement;
    expect(fill.style.width).toBe('0%');

    const node = { fftSize: 8, getByteTimeDomainData: (o: Uint8Array) => o.fill(255) } as unknown as AnalyserNode;
    act(() => setMicAnalyser(node));
    act(() => { vi.advanceTimersByTime(40); });
    expect(fill.className).toContain('unified-sensitivity-slider__fill');
    expect(fill.classList.contains('mic-meter__fill--clipping')).toBe(true);
    expect(fill.style.width).not.toBe('0%');

    act(() => setMicAnalyser(null));
    expect(fill.className).toContain('unified-sensitivity-slider__fill');
    expect(fill.style.width).toBe('0%');
  });

  it('updates track gradient and moving needle position when value changes', () => {
    const { container, rerender } = render(<UnifiedSensitivitySlider value={30} onChange={() => {}} />);

    const track = container.querySelector('.unified-sensitivity-slider__track') as HTMLDivElement;
    expect(track.style.background).toContain('var(--orange) 30%');

    rerender(<UnifiedSensitivitySlider value={65} onChange={() => {}} />);
    expect(track.style.background).toContain('var(--orange) 65%');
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
