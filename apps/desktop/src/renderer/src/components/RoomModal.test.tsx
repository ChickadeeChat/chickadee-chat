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

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ label: 'General' }));
    expect(screen.getByText('A room with that name already exists.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('creates with no limit and every feature on unless told otherwise', () => {
    const onSubmit = vi.fn(() => null);
    render(<RoomModal onSubmit={onSubmit} onClose={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Raid Night'), { target: { value: 'General' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));

    const draft = (onSubmit.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(draft.userLimit).toBeUndefined();
    expect(draft.featuresOff).toBeUndefined();
  });

  it('sends the features switched off', () => {
    const onSubmit = vi.fn(() => null);
    render(<RoomModal onSubmit={onSubmit} onClose={vi.fn()} />);

    fireEvent.click(screen.getAllByRole('switch')[1]!);
    fireEvent.change(screen.getByPlaceholderText('e.g. Raid Night'), { target: { value: 'General' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ featuresOff: ['chat'] }));
  });
});
