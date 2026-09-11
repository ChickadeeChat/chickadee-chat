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

    fireEvent.click(itemNamed(container, 'Leave Space'));
    expect(onDeleteSpace).not.toHaveBeenCalled();
    expect(labels(container)).toContain('Confirm leave?');

    fireEvent.click(itemNamed(container, 'Confirm leave?'));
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
