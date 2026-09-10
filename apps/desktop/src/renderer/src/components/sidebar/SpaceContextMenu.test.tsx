// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';
import { SpaceContextMenu } from './SpaceContextMenu';

afterEach(cleanup);

const space: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };

const baseProps = {
  menu: { space, x: 10, y: 20 },
  isOwned: true,
  onSpaceSettings: vi.fn(),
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
  it('offers the action row MINUS Lock, the one item needing a live socket', () => {
    const { container } = render(<SpaceContextMenu {...baseProps} />);
    expect(labels(container)).toEqual(['Space Settings', 'Copy Space Code', 'Delete Space']);
  });

  it('adds Lock only for the connected Space', () => {
    const { container } = render(
      <SpaceContextMenu {...baseProps} canLock onToggleLock={vi.fn()} />,
    );
    expect(labels(container)).toContain('Lock Space');
  });

  it('says Leave rather than Delete when we do not own the Space', () => {
    const { container } = render(<SpaceContextMenu {...baseProps} isOwned={false} />);
    expect(labels(container)).toContain('Leave Space');
    expect(labels(container)).not.toContain('Delete Space');
  });

  it('arms before deleting, so one stray click cannot drop a Space', () => {
    const onDeleteSpace = vi.fn();
    const { container } = render(
      <SpaceContextMenu {...baseProps} onDeleteSpace={onDeleteSpace} />,
    );

    fireEvent.click(itemNamed(container, 'Delete Space'));
    expect(onDeleteSpace).not.toHaveBeenCalled();
    expect(labels(container)).toContain('Confirm delete?');

    fireEvent.click(itemNamed(container, 'Confirm delete?'));
    expect(onDeleteSpace).toHaveBeenCalledWith('space-1');
  });

  it('confirms the copy in place, since the menu outlives the click', () => {
    const onCopyCode = vi.fn();
    const { container } = render(<SpaceContextMenu {...baseProps} onCopyCode={onCopyCode} />);

    fireEvent.click(itemNamed(container, 'Copy Space Code'));
    expect(onCopyCode).toHaveBeenCalledWith('space-1');
    expect(labels(container)).toContain('Copied!');
  });
});
