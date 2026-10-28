// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatKeyEntry } from './ChatKeyEntry';

vi.mock('../../lib/spaceKey', () => ({ enterInviteCode: vi.fn(), awaitingVouch: () => false }));

afterEach(cleanup);

it('Escape closes the code field and keeps the key from the window, so fill screen stays', () => {
  const onWindowKey = vi.fn();
  window.addEventListener('keydown', onWindowKey);
  render(<ChatKeyEntry />);
  fireEvent.click(screen.getByRole('button', { name: 'Enter invite code' }));
  const placeholder = 'Paste the full invite code and press Enter';
  fireEvent.keyDown(screen.getByPlaceholderText(placeholder), { key: 'Escape' });
  expect(screen.queryByPlaceholderText(placeholder)).toBeNull();
  expect(onWindowKey).not.toHaveBeenCalled();
  window.removeEventListener('keydown', onWindowKey);
});
