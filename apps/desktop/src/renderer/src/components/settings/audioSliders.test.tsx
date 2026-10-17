// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { HoldTimeSlider, MicVolumeSlider, OutputVolumeSlider } from './audioSliders';

beforeEach(() => writeSettings({ micVolume: 0.5, outputVolume: 0.5, vadReleaseMs: 500 }));
afterEach(cleanup);

const range = (c: HTMLElement): HTMLInputElement => c.querySelector<HTMLInputElement>('input[type="range"]')!;

describe('audio sliders', () => {
  it('the mic slider writes micVolume and snaps 1.06 to 1 with its 0.08 threshold', () => {
    const { container } = render(<MicVolumeSlider />);
    fireEvent.change(range(container), { target: { value: '1.06' } });
    expect(readSetting('micVolume')).toBe(1);
    expect(readSetting('outputVolume')).toBe(0.5);
  });

  it('the output slider writes outputVolume and keeps 1.06 off the marker with its 0.04 threshold', () => {
    const { container } = render(<OutputVolumeSlider />);
    fireEvent.change(range(container), { target: { value: '1.06' } });
    expect(readSetting('outputVolume')).toBe(1.06);
    expect(readSetting('micVolume')).toBe(0.5);
  });

  it('the hold-time slider lands on a detent of vadReleaseMs', () => {
    const { container } = render(<HoldTimeSlider />);
    fireEvent.change(range(container), { target: { value: '4' } });
    expect(readSetting('vadReleaseMs')).toBe(1000);
  });
});
