// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { ProfileTab } from './ProfileTab';

afterEach(cleanup);
beforeEach(() => writeSettings({ displayName: 'Ada' }));

describe('ProfileTab', () => {
  it('brings the saved name back when the field is cleared and left', () => {
    render(<ProfileTab />);
    const input = screen.getByPlaceholderText('Your name') as HTMLInputElement;

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(input.value).toBe('Ada');
    expect(readSetting('displayName')).toBe('Ada');
  });
});
