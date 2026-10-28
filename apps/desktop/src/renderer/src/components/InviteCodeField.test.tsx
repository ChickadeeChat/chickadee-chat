// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InviteCodeField } from './InviteCodeField';

const enter = vi.hoisted(() => vi.fn<(code: string) => Promise<boolean>>());
vi.mock('../lib/spaceKey', () => ({ enterInviteCode: enter }));

afterEach(() => {
  cleanup();
  enter.mockReset();
});

const type = (input: HTMLElement, value: string, key = 'Enter'): void => {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key });
};

describe('InviteCodeField', () => {
  it('hands the code to the Space on Enter and clears once it is taken', async () => {
    enter.mockResolvedValue(true);
    const { getByLabelText } = render(<InviteCodeField />);
    const input = getByLabelText('Invite code') as HTMLInputElement;
    type(input, 'space#key');
    expect(enter).toHaveBeenCalledWith('space#key');
    await waitFor(() => expect(input.value).toBe(''));
  });

  it('keeps the code when it is not taken, and ignores other keys', async () => {
    enter.mockResolvedValue(false);
    const { getByLabelText } = render(<InviteCodeField />);
    const input = getByLabelText('Invite code') as HTMLInputElement;
    type(input, 'nope', 'a');
    expect(enter).not.toHaveBeenCalled();
    type(input, 'nope');
    await waitFor(() => expect(input.disabled).toBe(false));
    expect(input.value).toBe('nope');
  });
});
