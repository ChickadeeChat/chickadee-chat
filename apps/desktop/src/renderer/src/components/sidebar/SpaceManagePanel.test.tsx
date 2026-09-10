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

  it('renders the active Space first, and marks only it', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);
    const [first, second] = tiles(container);

    expect(tiles(container)).toHaveLength(2);
    expect(first.classList.contains('space-manage-grid-card--active')).toBe(true);
    expect(first.querySelector('.space-manage-grid-card__check')).not.toBeNull();
    expect(second.classList.contains('space-manage-grid-card--active')).toBe(false);
    expect(second.querySelector('.space-manage-grid-card__check')).toBeNull();
  });

  it('gives a bannered tile its image and scrim class; a bannerless one neither', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);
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
    const { container } = render(<SpaceManagePanel {...baseProps} />);

    for (const tile of tiles(container)) {
      expect(tile.classList.contains('space-manage-grid-card--compact')).toBe(true);
      expect(tile.querySelector('img')).toBeNull();
    }
  });

  it('keeps the tiles mounted through the closing animation, not one frame into it', () => {
    // Dropped on the `open` flag they vanish before the box collapses, taking
    // the footer up with them — the pop this transitionend gate exists to stop.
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

  it('drops the action row, since all four act on the Space we are in', () => {
    const { container } = render(<SpaceManagePanel {...noSpace} otherSpaces={[other]} />);

    expect(container.querySelector('.space-manage-panel__actions')).toBeNull();
    expect(tiles(container)).toHaveLength(1);
  });

  it('says so with nothing to switch to, rather than showing an empty grid', () => {
    const { container } = render(<SpaceManagePanel {...noSpace} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
    expect(container.querySelector('.space-manage-panel__empty')).not.toBeNull();
    // Create/Join is the whole point of the panel in this state.
    expect(container.querySelectorAll('.space-manage-panel__footer-btn')).toHaveLength(2);
  });

  it('keeps the menu open when leaving the Space, since it is the next step', () => {
    const onClose = vi.fn();
    const onDeleteSpace = vi.fn();
    const { container } = render(
      <SpaceManagePanel {...baseProps} onClose={onClose} onDeleteSpace={onDeleteSpace} />,
    );
    const leave = container.querySelector<HTMLElement>('.space-manage-action-btn--danger')!;

    fireEvent.click(leave);
    fireEvent.click(leave);

    expect(onDeleteSpace).toHaveBeenCalledWith(active.id);
    expect(onClose).not.toHaveBeenCalled();
  });
});
