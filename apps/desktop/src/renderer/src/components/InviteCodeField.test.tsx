// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InviteCodeField } from './InviteCodeField';

const enter = vi.hoisted(() => vi.fn<(code: string) => Promise<boolean>>());
vi.mock('../lib/spaceKey', () => ({ enterInviteCode: enter, awaitingVouch: () => false }));

afterEach(() => {
  cleanup();
  enter.mockReset();
});

const type = (input: HTMLElement, value: string, key = 'Enter'): void => {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key });
};

describe('InviteCodeField', () => {
  it('hands the code to the Space on Enter and, once taken, keeps it beside the check, read-only', async () => {
    enter.mockResolvedValue(true);
    const { getByLabelText, container } = render(<InviteCodeField />);
    const input = getByLabelText('Invite code') as HTMLTextAreaElement;
    type(input, 'space#key');
    expect(enter).toHaveBeenCalledWith('space#key');
    await waitFor(() => expect(container.querySelector('.ok-mark')).not.toBeNull());
    expect(input.value).toBe('space#key');
    expect(input.readOnly).toBe(true);
  });

  it('keeps the code when it is not taken, and ignores other keys', async () => {
    enter.mockResolvedValue(false);
    const { getByLabelText } = render(<InviteCodeField />);
    const input = getByLabelText('Invite code') as HTMLTextAreaElement;
    type(input, 'nope', 'a');
    expect(enter).not.toHaveBeenCalled();
    type(input, 'nope');
    await waitFor(() => expect(input.readOnly).toBe(false));
    expect(input.value).toBe('nope');
  });

  it('asks for the full code while focused and restores its prompt on blur', () => {
    const { getByLabelText } = render(<InviteCodeField />);
    const input = getByLabelText('Invite code') as HTMLTextAreaElement;
    expect(input.placeholder).toBe('Ask the Space owner for a new invite code');
    fireEvent.focus(input);
    expect(input.placeholder).toBe('Paste the full invite code and press Enter');
    fireEvent.blur(input);
    expect(input.placeholder).toBe('Ask the Space owner for a new invite code');
  });

  it('keeps Escape from the window, so fill screen stays', () => {
    const onWindowKey = vi.fn();
    window.addEventListener('keydown', onWindowKey);
    const { getByLabelText } = render(<InviteCodeField />);
    fireEvent.keyDown(getByLabelText('Invite code'), { key: 'Escape' });
    expect(onWindowKey).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onWindowKey);
  });
});
