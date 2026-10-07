// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Room } from '@chickadee/shared';
import { RoomContextMenu } from './RoomContextMenu';

afterEach(cleanup);

const room: Room = { id: 'gaming', label: 'Gaming', icon: 'sofa' };

const baseProps = {
  menu: { room, x: 10, y: 20 },
  onClose: vi.fn(),
  onRoomSettings: vi.fn(),
  onDeleteRoom: vi.fn(),
  onToggleLock: vi.fn(),
};

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('RoomContextMenu', () => {
  it('offers everyone Room Settings, and nothing they have no authority for', () => {
    const { container } = render(<RoomContextMenu {...baseProps} />);
    expect(labels(container)).toEqual(['Room Settings']);
  });

  it('adds the lock for moderation authority and Delete room for management', () => {
    const { container } = render(<RoomContextMenu {...baseProps} canLock canManage />);
    expect(labels(container)).toEqual(['Room Settings', 'Lock room', 'Delete room']);
  });

  it('gives managers, not moderators, a switch per saved feature that flips it and leaves the menu open', () => {
    const onToggleFeature = vi.fn();
    const onClose = vi.fn();
    const quiet = { ...baseProps, onClose, onToggleFeature, menu: { room: { ...room, featuresOff: ['reactions' as const] }, x: 10, y: 20 } };

    const moderator = render(<RoomContextMenu {...quiet} canLock />);
    expect(labels(moderator.container)).toEqual(['Room Settings', 'Lock room']);
    moderator.unmount();

    const { container } = render(<RoomContextMenu {...quiet} canManage />);
    const switches = Array.from(container.querySelectorAll('[role="menuitemcheckbox"]'));
    expect(switches.map((s) => [s.textContent, s.getAttribute('aria-checked')])).toEqual([
      ['Soundboard', 'true'],
      ['Chat', 'true'],
      ['Reactions', 'false'],
    ]);

    fireEvent.click(itemNamed(container, 'Chat'));
    expect(onToggleFeature).toHaveBeenCalledWith('gaming', 'chat', false);
    fireEvent.click(itemNamed(container, 'Reactions'));
    expect(onToggleFeature).toHaveBeenCalledWith('gaming', 'reactions', true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('opens Room Settings for the room it was opened on', () => {
    const onRoomSettings = vi.fn();
    const { container } = render(<RoomContextMenu {...baseProps} onRoomSettings={onRoomSettings} />);
    fireEvent.click(itemNamed(container, 'Room Settings'));
    expect(onRoomSettings).toHaveBeenCalledWith('gaming');
  });

  it('arms before deleting, so one stray click cannot delete a room', () => {
    const onDeleteRoom = vi.fn();
    const { container } = render(<RoomContextMenu {...baseProps} canManage onDeleteRoom={onDeleteRoom} />);

    fireEvent.click(itemNamed(container, 'Delete room'));
    expect(onDeleteRoom).not.toHaveBeenCalled();
    expect(labels(container)).toContain('Confirm delete?');

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(itemNamed(container, 'Confirm delete?'));
    later.mockRestore();
    expect(onDeleteRoom).toHaveBeenCalledWith('gaming');
  });

  it('renders dividers separating sections when features and delete are present', () => {
    const { container: plain } = render(<RoomContextMenu {...baseProps} />);
    expect(plain.querySelectorAll('.ctx-menu__divider').length).toBe(0);

    const { container: full } = render(
      <RoomContextMenu
        {...baseProps}
        canLock
        canManage
        onToggleFeature={vi.fn()}
      />,
    );
    expect(full.querySelectorAll('.ctx-menu__divider').length).toBe(2);
  });
});
