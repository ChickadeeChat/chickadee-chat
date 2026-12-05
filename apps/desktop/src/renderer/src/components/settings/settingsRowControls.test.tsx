// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DEFAULTS, readSetting, writeSettings } from '../../lib/settings';
import { SegmentedRow } from './SegmentedRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

afterEach(cleanup);

beforeEach(() => {
  writeSettings({ muteMode: 'toggle', audioQuality: 'high', autoAwayMinutes: 10, micVolume: 1, echoCancellation: true });
});

const MODES = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

describe('settings rows read and write their own setting', () => {
  it('ToggleRow shows the stored value under its row label and writes the opposite', () => {
    render(<ToggleRow row={ROWS.echoCancellation} />);
    const toggle = screen.getByRole('switch', { name: ROWS.echoCancellation.label });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(readSetting('echoCancellation')).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('SegmentedRow shows the stored value and writes the picked option', () => {
    render(<SegmentedRow row={ROWS.muteMode} options={MODES} />);
    expect(screen.getByText('Toggle').className).toContain('seg-btn--active');
    fireEvent.click(screen.getByText('Hold'));
    expect(readSetting('muteMode')).toBe('hold');
    expect(screen.getByText('Hold').className).toContain('seg-btn--active');
  });

  it('SelectRow shows the stored value and writes the picked option', () => {
    render(
      <SelectRow
        row={ROWS.audioQuality}
        options={[
          { value: 'high', label: 'High' },
          { value: 'saver', label: 'Low' },
        ]}
      />,
    );
    expect(screen.getByText('High')).toBeTruthy();
    fireEvent.click(screen.getByText('High'));
    fireEvent.click(screen.getByText('Low'));
    expect(readSetting('audioQuality')).toBe('saver');
  });

  it('SelectRow over a number setting writes a number', () => {
    render(
      <SelectRow
        row={ROWS.autoAwayMinutes}
        options={[
          { value: 0, label: 'Never' },
          { value: 10, label: 'After 10 minutes' },
          { value: 30, label: 'After 30 minutes' },
        ]}
      />,
    );
    expect(screen.getByText('After 10 minutes')).toBeTruthy();
    fireEvent.click(screen.getByText('After 10 minutes'));
    fireEvent.click(screen.getByText('After 30 minutes'));
    expect(readSetting('autoAwayMinutes')).toBe(30);
  });

  it('SliderRow shows the stored value, writes changes, and marks the DEFAULTS label', () => {
    render(
      <SliderRow
        row={ROWS.micVolume}
        slider={{ min: 0, max: 2, step: 0.05, labels: [{ value: 0, text: 'Zero' }, { value: DEFAULTS.micVolume, text: 'Default' }] }}
      />,
    );
    const input = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(Number(input.value)).toBe(1);
    expect(screen.getByText('Default').className).toContain('settings-slider-labels__center--default');
    expect(screen.getByText('Zero').className).not.toContain('settings-slider-labels__center--default');
    fireEvent.change(input, { target: { value: '1.5' } });
    expect(readSetting('micVolume')).toBe(1.5);
  });

  it('a write to another setting does not change the row', () => {
    render(<ToggleRow row={ROWS.echoCancellation} />);
    act(() => writeSettings({ autoGainControl: false }));
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    expect(readSetting('echoCancellation')).toBe(true);
  });
});
