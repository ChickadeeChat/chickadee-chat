// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Room } from '@chickadee/shared';
import { RoomSettingsModal } from './RoomSettingsModal';

afterEach(cleanup);

const room: Room = { id: 'gaming', label: 'Gaming', icon: 'sofa' };

const baseProps = {
  room,
  occupancy: 0,
  canManage: true,
  canModerate: true,
  canLock: false,
  isLive: true,
  locked: false,
  onUpdate: vi.fn(),
  onToggleLock: vi.fn(),
  onToggleFeature: vi.fn(),
  onClearChat: vi.fn(),
  onDelete: vi.fn(),
  onClose: vi.fn(),
};

describe('RoomSettingsModal', () => {
  it('arms Delete Room before deleting, then closes', () => {
    const onDelete = vi.fn();
    const onClose = vi.fn();
    render(<RoomSettingsModal {...baseProps} onDelete={onDelete} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Room' }));
    expect(onDelete).not.toHaveBeenCalled();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete?' }));
    later.mockRestore();
    expect(onDelete).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('gives someone without authority a read-only name and features, no Delete and no Moderation tab', () => {
    render(<RoomSettingsModal {...baseProps} canManage={false} canModerate={false} />);
    expect(screen.queryByRole('button', { name: 'Delete Room' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Moderation' })).toBeNull();
    expect((screen.getByLabelText('Room name') as HTMLInputElement).disabled).toBe(true);
    for (const s of screen.getAllByRole('switch')) {
      expect(s.closest('.settings-row')?.classList.contains('is-disabled')).toBe(true);
    }
  });

  it('commits a trimmed name, and sends nothing when the name did not change', () => {
    const onUpdate = vi.fn();
    render(<RoomSettingsModal {...baseProps} onUpdate={onUpdate} />);
    const input = screen.getByLabelText('Room name');

    fireEvent.change(input, { target: { value: '  Gaming ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ' Raid Night ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdate).toHaveBeenCalledWith({ label: 'Raid Night' });
  });

  it('never offers a user limit below the people already inside', () => {
    const { container } = render(<RoomSettingsModal {...baseProps} occupancy={4} />);
    fireEvent.click(container.querySelector('.custom-select__trigger')!);
    const options = Array.from(container.querySelectorAll('.custom-select__menu .menu-item')).map((o) => o.textContent);
    expect(options).toEqual(['8 users (max)', '7 users', '6 users', '5 users', '4 users']);
  });

  it('arms Clear history before clearing', () => {
    const onClearChat = vi.fn();
    render(<RoomSettingsModal {...baseProps} onClearChat={onClearChat} />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    expect(onClearChat).not.toHaveBeenCalled();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear?' }));
    later.mockRestore();
    expect(onClearChat).toHaveBeenCalled();
  });

  it('says why the lock is unavailable on an empty room', () => {
    render(<RoomSettingsModal {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Moderation' }));
    expect(screen.getByText(/Nobody is inside/)).toBeTruthy();
  });

  it('switches each saved feature on its own, empty room or not, showing the ones already off as off', () => {
    const onToggleFeature = vi.fn();
    render(<RoomSettingsModal {...baseProps} room={{ ...room, featuresOff: ['reactions'] }} onToggleFeature={onToggleFeature} />);
    const switches = screen.getAllByRole('switch');
    // Soundboard, chat and reactions, in that order.
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false']);

    fireEvent.click(switches[1]!);
    expect(onToggleFeature).toHaveBeenCalledWith('chat', false);
    fireEvent.click(switches[2]!);
    expect(onToggleFeature).toHaveBeenCalledWith('reactions', true);
  });
});
