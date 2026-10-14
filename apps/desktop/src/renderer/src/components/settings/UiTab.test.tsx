// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { UiTab } from './UiTab';

afterEach(cleanup);

describe('UiTab', () => {
  it('resets the UI accent to unset, which means the default accent', () => {
    writeSettings({ uiAccentColor: '#123456' });
    render(<UiTab />);

    fireEvent.click(screen.getByLabelText('Reset UI accent color to default'));
    expect(readSetting('uiAccentColor')).toBe('');
  });
});
