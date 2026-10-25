// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceHome: typeof import('./SpaceHome').SpaceHome;
let readSetting: typeof import('../../lib/settings').readSetting;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let modals: typeof import('../../lib/modals');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceHome } = await import('./SpaceHome'));
  ({ readSetting, writeSetting } = await import('../../lib/settings'));
  modals = await import('../../lib/modals');
});

afterEach(() => {
  cleanup();
  modals.resetModals();
});

const lounge: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };
const attic: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };

const tiles = (c: HTMLElement): HTMLElement[] =>
  Array.from(c.querySelectorAll<HTMLElement>('.space-manage-grid-card'));

describe('SpaceHome', () => {
  it('renders a tile per Space and enters the clicked one', () => {
    writeSetting('spaces', [lounge, attic]);
    writeSetting('activeSpaceId', null);
    const { container } = render(<SpaceHome />);

    expect(tiles(container).map((t) => t.textContent)).toEqual(['Lounge', 'Attic']);
    fireEvent.click(tiles(container)[1]);
    expect(readSetting('activeSpaceId')).toBe('space-2');
  });

  it('shows the empty copy and no tiles when no Space is stored', () => {
    writeSetting('spaces', []);
    const { container } = render(<SpaceHome />);

    expect(tiles(container)).toHaveLength(0);
    expect(container.querySelector('.space-home__empty')).not.toBeNull();
  });

  it('opens Space setup on Add Space, with or without stored Spaces', () => {
    for (const spaces of [[lounge, attic], []]) {
      writeSetting('spaces', spaces);
      const { container } = render(<SpaceHome />);

      fireEvent.click(container.querySelector<HTMLElement>('button[aria-label="Add Space"]')!);
      expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'create' });
      cleanup();
      modals.resetModals();
    }
  });
});
