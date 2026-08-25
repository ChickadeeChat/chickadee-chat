// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MAX_CUSTOM_STATUS_LEN } from '@chickadee/shared';
import { CustomStatusEditor } from './CustomStatusEditor';

describe('CustomStatusEditor', () => {
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    status: null,
    expiresAt: null,
    recents: [],
    onRemoveRecent: vi.fn(),
    onApply: vi.fn(),
  };

  it('renders with initial status text', () => {
    const { getByLabelText } = render(
      <CustomStatusEditor
        {...defaultProps}
        status={{ emoji: '🎮', text: 'playing games' }}
      />,
    );
    const input = getByLabelText('Custom status') as HTMLInputElement;
    expect(input.value).toBe('playing games');
  });

  it('allows typing text within the 60 character limit', () => {
    const { getByLabelText } = render(<CustomStatusEditor {...defaultProps} />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'Working from home' } });
    expect(input.value).toBe('Working from home');
  });

  it('clamps typed text at MAX_CUSTOM_STATUS_LEN (60) characters', () => {
    const { getByLabelText } = render(<CustomStatusEditor {...defaultProps} />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    const longText = 'a'.repeat(80);
    fireEvent.change(input, { target: { value: longText } });
    expect(input.value).toBe('a'.repeat(MAX_CUSTOM_STATUS_LEN));
    expect(input.value.length).toBe(60);
  });

  it('clamps multi-byte emojis by grapheme cluster without corrupting compound emojis', () => {
    const { getByLabelText } = render(<CustomStatusEditor {...defaultProps} />);
    const input = getByLabelText('Custom status') as HTMLInputElement;

    const GAMEPAD = '🎮'; // 1 grapheme, 2 UTF-16 code units
    const emojis = GAMEPAD.repeat(70);
    fireEvent.change(input, { target: { value: emojis } });

    // Should be exactly 60 graphemes (60 * 2 = 120 UTF-16 units)
    expect(input.value).toBe(GAMEPAD.repeat(MAX_CUSTOM_STATUS_LEN));
  });

  it('commits sanitized status on blur or enter key', () => {
    const onApply = vi.fn();
    const { getByLabelText } = render(
      <CustomStatusEditor {...defaultProps} onApply={onApply} />,
    );
    const input = getByLabelText('Custom status') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'In a meeting' } });
    fireEvent.blur(input);

    expect(onApply).toHaveBeenCalledWith(
      { emoji: '', text: 'In a meeting' },
      null,
    );
  });

  it('clears text and calls onApply(null, null) when clear button is clicked', () => {
    const onApply = vi.fn();
    const { getByLabelText, getByTitle } = render(
      <CustomStatusEditor
        {...defaultProps}
        status={{ emoji: '🎮', text: 'playing' }}
        onApply={onApply}
      />,
    );
    const clearBtn = getByTitle('Clear status');
    fireEvent.click(clearBtn);

    const input = getByLabelText('Custom status') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(onApply).toHaveBeenCalledWith(null, null);
  });
});
