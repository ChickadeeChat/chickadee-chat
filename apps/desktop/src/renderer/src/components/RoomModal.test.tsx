// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import.
let RoomModal: typeof import('./RoomModal').RoomModal;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'me' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  ({ RoomModal } = await import('./RoomModal'));
});

afterEach(cleanup);

describe('RoomModal', () => {
  it('shows why a name was refused, and stays open for another', () => {
    const onSubmit = vi.fn(() => 'A room with that name already exists.');
    const onClose = vi.fn();
    render(<RoomModal onSubmit={onSubmit} onClose={onClose} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Raid Night'), { target: { value: 'General' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));

    expect(onSubmit).toHaveBeenCalledWith('General', expect.any(String));
    expect(screen.getByText('A room with that name already exists.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
