// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { readSetting, writeSettings } from '../lib/settings';
import { InputModeMenu } from './InputModeMenu';

const fakeRect = {
  top: 100,
  bottom: 140,
  left: 200,
  right: 250,
  width: 50,
  height: 40,
  x: 200,
  y: 100,
  toJSON: () => {},
} as DOMRect;

describe('InputModeMenu', () => {
  beforeEach(() => {
    writeSettings({ inputMode: 'voice', pttMode: 'hold', pushToTalkKey: 'Space', vadThreshold: 0.05, vadReleaseMs: 500 });
  });

  afterEach(() => {
    cleanup();
  });

  const props = {
    onOpenVoiceSettings: vi.fn(),
    onClose: vi.fn(),
    anchorRect: fakeRect,
  };

  it('renders voice mode with Threshold and Voice hold time compact displays', () => {
    const { getByText, queryByText } = render(<InputModeMenu {...props} />);

    expect(getByText(/Threshold —/)).not.toBeNull();
    expect(getByText('Voice hold time — 500 ms')).not.toBeNull();
    expect(queryByText('Push-to-talk keybind')).toBeNull();
  });

  it('follows the stored voice hold time', () => {
    writeSettings({ vadReleaseMs: 1500 });
    const { getByText } = render(<InputModeMenu {...props} />);
    expect(getByText('Voice hold time — 1500 ms')).not.toBeNull();

    act(() => writeSettings({ vadReleaseMs: 250 }));
    expect(getByText('Voice hold time — 250 ms')).not.toBeNull();
  });

  it('saves the voice hold time from its slider', () => {
    const { baseElement } = render(<InputModeMenu {...props} />);

    const sliders = baseElement.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(sliders.length).toBe(2);

    // The second slider is Voice hold time (discrete detents)
    fireEvent.change(sliders[1], { target: { value: '4' } }); // index 4 = 1000ms
    expect(readSetting('vadReleaseMs')).toBe(1000);
  });

  it('renders PTT mode controls and hides voice sliders', () => {
    writeSettings({ inputMode: 'ptt' });
    const { queryByText, getByText, baseElement } = render(<InputModeMenu {...props} />);

    expect(queryByText(/Voice hold time/)).toBeNull();
    expect(queryByText(/Threshold —/)).toBeNull();
    expect(getByText('PTT Mode')).not.toBeNull();
    expect(baseElement.querySelector('.kb-control')).not.toBeNull();
  });

  it('switches the mode and opens Voice Settings', () => {
    const onOpenVoiceSettings = vi.fn();
    const { getByText } = render(<InputModeMenu {...props} onOpenVoiceSettings={onOpenVoiceSettings} />);

    fireEvent.click(getByText('Push-Talk'));
    expect(readSetting('inputMode')).toBe('ptt');

    fireEvent.click(getByText('Voice Settings'));
    expect(onOpenVoiceSettings).toHaveBeenCalledTimes(1);
  });
});
