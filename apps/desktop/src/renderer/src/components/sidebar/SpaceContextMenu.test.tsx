// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';
import { readOpenModal, resetModals } from '../../lib/modals';
import { SpaceContextMenu } from './SpaceContextMenu';

afterEach(() => {
  cleanup();
  resetModals();
});

const space: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };

const baseProps = {
  menu: { space, x: 10, y: 20 },
  isOwned: true,
  onCopyCode: vi.fn(),
  onDeleteSpace: vi.fn(),
  onClose: vi.fn(),
};

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('SpaceContextMenu', () => {
  it('omits Delete Space for owners, offering Settings and Copy', () => {
    const { container } = render(<SpaceContextMenu {...baseProps} />);
    expect(labels(container)).toEqual(['Space Settings', 'Copy Space Code']);
  });

  it('offers Leave Space when we do not own the Space', () => {
    const { container } = render(<SpaceContextMenu {...baseProps} isOwned={false} />);
    expect(labels(container)).toContain('Leave Space');
    expect(labels(container)).not.toContain('Delete Space');
  });

  it('arms before leaving, so one stray click cannot drop a Space', () => {
    const onDeleteSpace = vi.fn();
    const { container } = render(
      <SpaceContextMenu {...baseProps} isOwned={false} onDeleteSpace={onDeleteSpace} />,
    );

    const leave = itemNamed(container, 'Leave Space');
    fireEvent.click(leave);
    expect(onDeleteSpace).not.toHaveBeenCalled();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(leave);
    later.mockRestore();
    expect(onDeleteSpace).toHaveBeenCalledWith('space-1');
  });

  it('confirms the copy in place, since the menu outlives the click', async () => {
    const onCopyCode = vi.fn().mockResolvedValue(true);
    const { container } = render(<SpaceContextMenu {...baseProps} onCopyCode={onCopyCode} />);

    fireEvent.click(itemNamed(container, 'Copy Space Code'));
    expect(onCopyCode).toHaveBeenCalledWith('space-1');
    await waitFor(() => expect(labels(container)).toContain('Copied!'));
  });

  it('closes without confirming when nothing was copied', async () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceContextMenu {...baseProps} onCopyCode={vi.fn().mockResolvedValue(false)} onClose={onClose} />);

    fireEvent.click(itemNamed(container, 'Copy Space Code'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(labels(container)).not.toContain('Copied!');
  });

  it('renders a divider before Leave Space for non-owners', () => {
    const { container: owned } = render(<SpaceContextMenu {...baseProps} isOwned={true} />);
    expect(owned.querySelectorAll('.ctx-menu__divider').length).toBe(0);

    const { container: notOwned } = render(<SpaceContextMenu {...baseProps} isOwned={false} />);
    expect(notOwned.querySelectorAll('.ctx-menu__divider').length).toBe(1);
  });

  describe('isHeader (active space header right-click)', () => {
    it('shows Space Settings, Lock space, Copy Space Code, Create Space, and Join Space for owners', () => {
      const onToggleLock = vi.fn();
      const onClose = vi.fn();

      const { container } = render(
        <SpaceContextMenu
          {...baseProps}
          isHeader={true}
          isOwned={true}
          locked={false}
          onToggleLock={onToggleLock}
          offerAdd
          onClose={onClose}
        />,
      );

      expect(labels(container)).toEqual([
        'Space Settings',
        'Lock space',
        'Copy Space Code',
        'Create Space',
        'Join Space',
      ]);
      expect(container.querySelectorAll('.ctx-menu__divider').length).toBe(2);

      fireEvent.click(itemNamed(container, 'Lock space'));
      expect(onToggleLock).toHaveBeenCalledWith(true);
      expect(onClose).toHaveBeenCalled();
    });

    it('shows Unlock space when currently locked', () => {
      const { container } = render(
        <SpaceContextMenu
          {...baseProps}
          isHeader={true}
          isOwned={true}
          locked={true}
          onToggleLock={vi.fn()}
        />,
      );
      expect(labels(container)).toContain('Unlock space');
    });

    it('omits Lock space and Leave Space for non-owners in header menu', () => {
      const { container } = render(
        <SpaceContextMenu
          {...baseProps}
          isHeader={true}
          isOwned={false}
          offerAdd
        />,
      );
      expect(labels(container)).toEqual([
        'Space Settings',
        'Copy Space Code',
        'Create Space',
        'Join Space',
      ]);
      expect(labels(container)).not.toContain('Lock space');
      expect(labels(container)).not.toContain('Leave Space');
      expect(labels(container)).not.toContain('Delete Space');
    });

    it('opens Space setup on Create and Join and closes the menu', () => {
      const onClose = vi.fn();

      const { container } = render(
        <SpaceContextMenu
          {...baseProps}
          isHeader={true}
          offerAdd
          onClose={onClose}
        />,
      );

      fireEvent.click(itemNamed(container, 'Create Space'));
      expect(readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'create' });
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.click(itemNamed(container, 'Join Space'));
      expect(readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'join' });
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });
});
