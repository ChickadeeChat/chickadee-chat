// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceManagePanel: typeof import('./SpaceManagePanel').SpaceManagePanel;
let writeSetting: typeof import('../../lib/settings').writeSetting;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceManagePanel } = await import('./SpaceManagePanel'));
  ({ writeSetting } = await import('../../lib/settings'));
});

afterEach(cleanup);
beforeEach(() => writeSetting('hideSpaceBanner', false));

const BANNER = 'data:image/webp;base64,AAAA';

const active: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], bannerDataUrl: BANNER };
const other: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };

const baseProps = {
  open: true,
  activeSpace: active,
  otherSpaces: [other],
  myUserId: 'u-me',
  onSpaceSettings: vi.fn(),
  onDeleteSpace: vi.fn(),
  onSelectSpace: vi.fn(),
  onCreateSpace: vi.fn(),
  onJoinSpace: vi.fn(),
  onClose: vi.fn(),
};

const tiles = (c: HTMLElement): HTMLElement[] =>
  Array.from(c.querySelectorAll<HTMLElement>('.space-manage-grid-card'));

describe('SpaceManagePanel — the switcher grid', () => {
  it('mounts no tiles while the menu is shut, so no banner decodes behind it', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} open={false} />);
    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
  });

  it('marks the panel inert when closed so it cannot be tabbed into', () => {
    const { container, rerender } = render(<SpaceManagePanel {...baseProps} open={false} />);
    const panel = container.querySelector('.space-manage-panel')!;
    expect(panel.hasAttribute('inert')).toBe(true);

    rerender(<SpaceManagePanel {...baseProps} open />);
    expect(panel.hasAttribute('inert')).toBe(false);
  });

  it('leaves the active Space out — the banner above already shows it', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);

    expect(tiles(container).map((t) => t.textContent)).toEqual(['Attic']);
  });

  it('gives a bannered tile its image and scrim class; a bannerless one neither', () => {
    const { container } = render(
      <SpaceManagePanel
        {...baseProps}
        otherSpaces={[{ ...other, id: 'space-3', bannerDataUrl: BANNER }, other]}
      />,
    );
    const [bannered, flat] = tiles(container);

    expect(bannered.classList.contains('space-manage-grid-card--banner')).toBe(true);
    expect(bannered.querySelector('img')).not.toBeNull();

    expect(flat.classList.contains('space-manage-grid-card--banner')).toBe(false);
    expect(flat.querySelector('img')).toBeNull();
    // The flat fill and its measured ink both have to be there, or the name is
    // unreadable on whatever colour the Space resolved to.
    expect(flat.style.getPropertyValue('--space-fill')).toMatch(/^#[0-9a-f]{6}$/i);
    expect(flat.style.color).not.toBe('');
  });

  it('drops every thumbnail when banners are hidden, even for a Space that has one', () => {
    writeSetting('hideSpaceBanner', true);
    const { container } = render(
      <SpaceManagePanel {...baseProps} otherSpaces={[{ ...other, bannerDataUrl: BANNER }]} />,
    );

    for (const tile of tiles(container)) {
      expect(tile.classList.contains('space-manage-grid-card--compact')).toBe(true);
      expect(tile.querySelector('img')).toBeNull();
    }
  });

  it('keeps the tiles mounted through the closing animation, not one frame into it', () => {
    // Dropped on the `open` flag they vanish before the box collapses — the
    // pop this transitionend gate exists to stop.
    const { container, rerender } = render(<SpaceManagePanel {...baseProps} />);
    const panel = container.querySelector('.space-manage-panel')!;

    rerender(<SpaceManagePanel {...baseProps} open={false} />);
    expect(container.querySelector('.space-manage-panel__grid')).not.toBeNull();

    fireEvent.transitionEnd(panel, { propertyName: 'grid-template-rows' });
    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
  });

  it('ignores a transitionEnd from anything but the reveal', () => {
    const { container, rerender } = render(<SpaceManagePanel {...baseProps} />);
    const panel = container.querySelector('.space-manage-panel')!;

    rerender(<SpaceManagePanel {...baseProps} open={false} />);
    fireEvent.transitionEnd(panel, { propertyName: 'filter' });
    expect(container.querySelector('.space-manage-panel__grid')).not.toBeNull();
  });
});

describe('SpaceManagePanel — out of a Space', () => {
  const noSpace = { ...baseProps, activeSpace: null, otherSpaces: [] };

  it('renders Create and Join in the action row when out of a Space', () => {
    const { container } = render(<SpaceManagePanel {...noSpace} otherSpaces={[other]} />);

    const labels = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.space-manage-panel__actions button'),
    ).map((b) => b.getAttribute('aria-label'));

    expect(labels).toEqual(['Create Space', 'Join Space']);
    expect(tiles(container)).toHaveLength(1);
  });

  it('omits the tile grid when out of a Space with nothing to switch to', () => {
    const { container } = render(<SpaceManagePanel {...noSpace} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
    expect(container.querySelector('.space-manage-panel__actions')).not.toBeNull();
  });

  it('omits the tile grid inside a Space that is the only one stored', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} otherSpaces={[]} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
    expect(container.querySelector('.space-manage-panel__actions')).not.toBeNull();
  });

  it('orders action buttons: Create and Join on the left, Copy Code and Space Settings on the right', () => {
    const { container } = render(
      <SpaceManagePanel {...baseProps} activeSpace={active} />,
    );
    const labels = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.space-manage-panel__actions button'),
    ).map((b) => b.getAttribute('aria-label'));

    expect(labels).toEqual([
      'Create Space',
      'Join Space',
      'Copy Space Code',
      'Space Settings',
    ]);
  });

  it('triggers onCreateSpace and onJoinSpace from the action row', () => {
    const onCreateSpace = vi.fn();
    const onJoinSpace = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <SpaceManagePanel
        {...baseProps}
        onCreateSpace={onCreateSpace}
        onJoinSpace={onJoinSpace}
        onClose={onClose}
      />,
    );

    const createBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.space-manage-panel__actions button'),
    ).find((b) => b.getAttribute('aria-label') === 'Create Space')!;
    fireEvent.click(createBtn);
    expect(onCreateSpace).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    const joinBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.space-manage-panel__actions button'),
    ).find((b) => b.getAttribute('aria-label') === 'Join Space')!;
    fireEvent.click(joinBtn);
    expect(onJoinSpace).toHaveBeenCalled();
  });
});

