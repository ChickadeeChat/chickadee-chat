// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MAX_CUSTOM_STATUS_LEN } from '@chickadee/shared';
import { readSetting, writeSettings } from '../lib/settings';
import { CustomStatusEditor } from './CustomStatusEditor';

describe('CustomStatusEditor', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    writeSettings({ customStatusEmoji: '', customStatusText: '', customStatusExpiresAt: null });
  });

  const applied = () => ({
    emoji: readSetting('customStatusEmoji'),
    text: readSetting('customStatusText'),
    expiresAt: readSetting('customStatusExpiresAt'),
  });

  it('renders with initial status text', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'playing games' });
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status') as HTMLInputElement;
    expect(input.value).toBe('playing games');
  });

  it('allows typing text within the 60 character limit', () => {
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'Working from home' } });
    expect(input.value).toBe('Working from home');
  });

  it('clamps typed text at MAX_CUSTOM_STATUS_LEN (60) characters', () => {
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    const longText = 'a'.repeat(80);
    fireEvent.change(input, { target: { value: longText } });
    expect(input.value).toBe('a'.repeat(MAX_CUSTOM_STATUS_LEN));
    expect(input.value.length).toBe(60);
  });

  it('clamps multi-byte emojis by grapheme cluster without corrupting compound emojis', () => {
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    const GAMEPAD = '🎮'; // 1 grapheme, 2 UTF-16 code units
    const emojis = GAMEPAD.repeat(70);
    fireEvent.change(input, { target: { value: emojis } });

    // Should be exactly 60 graphemes (60 * 2 = 120 UTF-16 units)
    expect(input.value).toBe(GAMEPAD.repeat(MAX_CUSTOM_STATUS_LEN));
  });

  it('commits sanitized status on blur or enter key', () => {
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'In a meeting' } });
    fireEvent.blur(input);

    expect(applied()).toEqual({ emoji: '', text: 'In a meeting', expiresAt: null });
  });

  it('clears the text and the stored status when clear is clicked', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'playing' });
    const { getByLabelText, getByTitle } = render(<CustomStatusEditor />);
    const clearBtn = getByTitle('Clear status');
    fireEvent.click(clearBtn);

    const input = getByLabelText('Custom status') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(applied()).toEqual({ emoji: '', text: '', expiresAt: null });
  });
});

/**
 * The countdown. The chip shown for a status already counting down is only the
 * preset nearest its deadline, so an edit keeps the deadline and only a chip
 * click sets a new one.
 */
describe('CustomStatusEditor countdown', () => {
  const NOW = new Date('2026-10-18T12:00:00').getTime();
  const MIN = 60_000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    writeSettings({ customStatusEmoji: '', customStatusText: '', customStatusExpiresAt: null });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('keeps the deadline when the text is edited', () => {
    // 20 minutes left: the chip reads 30m, which an edit must not restart from.
    writeSettings({ customStatusEmoji: '', customStatusText: 'In a meetnig', customStatusExpiresAt: NOW + 20 * MIN });
    const { getByLabelText } = render(<CustomStatusEditor />);
    const input = getByLabelText('Custom status');
    fireEvent.change(input, { target: { value: 'In a meeting' } });
    fireEvent.blur(input);

    expect(readSetting('customStatusText')).toBe('In a meeting');
    expect(readSetting('customStatusExpiresAt')).toBe(NOW + 20 * MIN);
  });

  it('keeps the deadline when the emoji is picked', () => {
    writeSettings({ customStatusEmoji: '', customStatusText: 'Busy', customStatusExpiresAt: NOW + 20 * MIN });
    const { getByTitle } = render(<CustomStatusEditor />);
    fireEvent.click(getByTitle('Add a status emoji'));
    fireEvent.click(document.querySelector<HTMLButtonElement>('.emoji-picker-pop__btn')!);

    expect(readSetting('customStatusEmoji')).not.toBe('');
    expect(readSetting('customStatusExpiresAt')).toBe(NOW + 20 * MIN);
  });

  it('sets a new deadline from now when a chip is clicked', () => {
    writeSettings({ customStatusEmoji: '', customStatusText: 'Busy', customStatusExpiresAt: null });
    const { getByText } = render(<CustomStatusEditor />);
    fireEvent.click(getByText('4h'));

    expect(readSetting('customStatusExpiresAt')).toBe(NOW + 240 * MIN);
  });

  it('gives a new status the chip shown', () => {
    const { getByLabelText, getByText } = render(<CustomStatusEditor />);
    fireEvent.click(getByText('30m'));
    expect(readSetting('customStatusExpiresAt')).toBeNull();

    const input = getByLabelText('Custom status');
    fireEvent.change(input, { target: { value: 'Lunch' } });
    fireEvent.blur(input);
    expect(readSetting('customStatusExpiresAt')).toBe(NOW + 30 * MIN);
  });
});
