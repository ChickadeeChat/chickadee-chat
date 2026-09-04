// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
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
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    inputMode: 'voice' as const,
    onSwitchMode: vi.fn(),
    pttMode: 'hold' as const,
    onChangePttMode: vi.fn(),
    pushToTalkKey: 'Space',
    onChangePushToTalkKey: vi.fn(),
    vadThreshold: 0.05,
    onChangeVadThreshold: vi.fn(),
    vadReleaseMs: 500,
    onChangeVadReleaseMs: vi.fn(),
    onOpenVoiceSettings: vi.fn(),
    onClose: vi.fn(),
    anchorRect: fakeRect,
  };

  it('renders voice mode with Threshold and Voice hold time compact displays', () => {
    const { getByText, queryByText } = render(<InputModeMenu {...defaultProps} />);

    expect(getByText(/Threshold —/)).not.toBeNull();
    expect(getByText('Voice hold time — 500 ms')).not.toBeNull();
    expect(queryByText('Push-to-talk keybind')).toBeNull();
  });

  it('updates compact display when vadReleaseMs changes', () => {
    const { getByText, rerender } = render(
      <InputModeMenu {...defaultProps} vadReleaseMs={1500} />
    );
    expect(getByText('Voice hold time — 1500 ms')).not.toBeNull();

    rerender(<InputModeMenu {...defaultProps} vadReleaseMs={250} />);
    expect(getByText('Voice hold time — 250 ms')).not.toBeNull();
  });

  it('calls onChangeVadReleaseMs when adjusting voice hold time slider', () => {
    const onChangeVadReleaseMs = vi.fn();
    const { baseElement } = render(
      <InputModeMenu {...defaultProps} onChangeVadReleaseMs={onChangeVadReleaseMs} />
    );

    const sliders = baseElement.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(sliders.length).toBe(2);

    // The second slider is Voice hold time (discrete detents)
    const holdSlider = sliders[1];
    fireEvent.change(holdSlider, { target: { value: '4' } }); // index 4 = 1000ms
    expect(onChangeVadReleaseMs).toHaveBeenCalledWith(1000);
  });

  it('renders PTT mode controls and hides voice sliders', () => {
    const { queryByText, getByText, baseElement } = render(
      <InputModeMenu {...defaultProps} inputMode="ptt" />
    );

    expect(queryByText(/Voice hold time/)).toBeNull();
    expect(queryByText(/Threshold —/)).toBeNull();
    expect(getByText('PTT Mode')).not.toBeNull();
    expect(baseElement.querySelector('.kb-control')).not.toBeNull();
  });

  it('invokes onSwitchMode and onOpenVoiceSettings callbacks', () => {
    const onSwitchMode = vi.fn();
    const onOpenVoiceSettings = vi.fn();
    const { getByText } = render(
      <InputModeMenu
        {...defaultProps}
        onSwitchMode={onSwitchMode}
        onOpenVoiceSettings={onOpenVoiceSettings}
      />
    );

    fireEvent.click(getByText('Push-Talk'));
    expect(onSwitchMode).toHaveBeenCalledWith('ptt');

    fireEvent.click(getByText('Voice Settings'));
    expect(onOpenVoiceSettings).toHaveBeenCalledTimes(1);
  });
});
