// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';

describe('UnifiedSensitivitySlider', () => {
  it('registers and unregisters the bar element in the bars set', () => {
    const bars = { current: new Set<HTMLDivElement>() };
    const { container, unmount } = render(
      <UnifiedSensitivitySlider
        value={25}
        onChange={() => {}}
        bars={bars}
      />
    );

    const fillBar = container.querySelector('.unified-sensitivity-slider__fill') as HTMLDivElement;
    expect(fillBar).not.toBeNull();
    expect(bars.current.has(fillBar)).toBe(true);

    const track = container.querySelector('.unified-sensitivity-slider__track') as HTMLDivElement;
    expect(track.style.background).toContain('var(--orange) 25%');

    // Moving tick needle is rendered at value position
    const ticks = container.querySelectorAll('.settings-slider-tick');
    // 1 moving needle + 3 static markers = 4 ticks
    expect(ticks.length).toBe(4);

    unmount();
    expect(bars.current.has(fillBar)).toBe(false);
  });

  it('updates track gradient and moving needle position when value changes', () => {
    const bars = { current: new Set<HTMLDivElement>() };
    const { container, rerender } = render(
      <UnifiedSensitivitySlider
        value={30}
        onChange={() => {}}
        bars={bars}
      />
    );

    const track = container.querySelector('.unified-sensitivity-slider__track') as HTMLDivElement;
    expect(track.style.background).toContain('var(--orange) 30%');

    rerender(
      <UnifiedSensitivitySlider
        value={65}
        onChange={() => {}}
        bars={bars}
      />
    );
    expect(track.style.background).toContain('var(--orange) 65%');
  });

  it('calls onChange with new value on user input and snaps near markers', () => {
    const bars = { current: new Set<HTMLDivElement>() };
    const onChange = vi.fn();
    const { container } = render(
      <UnifiedSensitivitySlider
        value={20}
        onChange={onChange}
        bars={bars}
      />
    );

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
