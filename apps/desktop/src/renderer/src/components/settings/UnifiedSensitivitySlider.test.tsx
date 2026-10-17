// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { resetMicLevel, setMicAnalyser } from '../../lib/micLevel';
import { pctToThreshold } from '../../lib/audioGate';
import { readSetting, writeSettings } from '../../lib/settings';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';

const setPct = (pct: number): void => writeSettings({ vadThreshold: pctToThreshold(pct) });

afterEach(() => {
  resetMicLevel();
  vi.useRealTimers();
});

describe('UnifiedSensitivitySlider', () => {
  it('fills the track to the value with the meter inside it and three markers', () => {
    setPct(25);
    const { container } = render(<UnifiedSensitivitySlider />);

    expect(container.querySelector('.unified-sensitivity-slider__meter .mic-meter__fill')).not.toBeNull();
    const track = container.querySelector('.settings-slider-container') as HTMLDivElement;
    expect(track.style.getPropertyValue('--fill')).toBe('25%');
    expect(container.querySelectorAll('.settings-slider-tick').length).toBe(3);
  });

  // The fill is driven by lib/micLevel and keeps its own class through every
  // analyser change: a writer that replaced className once left it wrong for good.
  it('keeps its fill class with no analyser, then drives level and clipping once one arrives', () => {
    vi.useFakeTimers();
    setPct(25);
    const { container } = render(<UnifiedSensitivitySlider />);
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
    setPct(30);
    const { container } = render(<UnifiedSensitivitySlider />);

    const track = container.querySelector('.settings-slider-container') as HTMLDivElement;
    expect(track.style.getPropertyValue('--fill')).toBe('30%');

    act(() => setPct(65));
    expect(track.style.getPropertyValue('--fill')).toBe('65%');
  });

  it('writes vadThreshold through pctToThreshold and snaps near markers', () => {
    setPct(20);
    const { container } = render(<UnifiedSensitivitySlider />);
    const input = container.querySelector('input[type="range"]') as HTMLInputElement;

    // 51 magnetically snaps to the 50 marker (snapThreshold 1.5)
    fireEvent.change(input, { target: { value: '51' } });
    expect(readSetting('vadThreshold')).toBe(pctToThreshold(50));

    fireEvent.change(input, { target: { value: '75' } });
    expect(readSetting('vadThreshold')).toBe(pctToThreshold(75));
  });
});
