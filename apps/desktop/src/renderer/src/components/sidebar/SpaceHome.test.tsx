// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceHome: typeof import('./SpaceHome').SpaceHome;
let modals: typeof import('../../lib/modals');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceHome } = await import('./SpaceHome'));
  modals = await import('../../lib/modals');
});

afterEach(() => {
  cleanup();
  modals.resetModals();
});

const lounge: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };
const attic: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };

const baseProps = {
  spaces: [lounge, attic],
  myUserId: 'u-me',
  onSelectSpace: vi.fn(),
  onDeleteSpace: vi.fn(),
};

const tiles = (c: HTMLElement): HTMLElement[] =>
  Array.from(c.querySelectorAll<HTMLElement>('.space-manage-grid-card'));

describe('SpaceHome', () => {
  it('renders a tile per Space and selects the clicked one', () => {
    const onSelectSpace = vi.fn();
    const { container } = render(<SpaceHome {...baseProps} onSelectSpace={onSelectSpace} />);

    expect(tiles(container).map((t) => t.textContent)).toEqual(['Lounge', 'Attic']);
    fireEvent.click(tiles(container)[1]);
    expect(onSelectSpace).toHaveBeenCalledWith('space-2');
  });

  it('shows the empty copy and no tiles when no Space is stored', () => {
    const { container } = render(<SpaceHome {...baseProps} spaces={[]} />);

    expect(tiles(container)).toHaveLength(0);
    expect(container.querySelector('.space-home__empty')).not.toBeNull();
  });

  it('opens Space setup on Create and on Join', () => {
    const { container } = render(<SpaceHome {...baseProps} />);
    const button = (label: string): HTMLElement =>
      container.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;

    fireEvent.click(button('Create Space'));
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'create' });
    fireEvent.click(button('Join Space'));
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'join' });
  });
});
