// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceManagePanel: typeof import('./SpaceManagePanel').SpaceManagePanel;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let readSetting: typeof import('../../lib/settings').readSetting;
let outbox: typeof import('../../lib/outbox');
let modals: typeof import('../../lib/modals');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceManagePanel } = await import('./SpaceManagePanel'));
  ({ writeSetting, readSetting } = await import('../../lib/settings'));
  outbox = await import('../../lib/outbox');
  modals = await import('../../lib/modals');
});

afterEach(() => {
  cleanup();
  modals.resetModals();
});
beforeEach(() => {
  writeSetting('hideSpaceBanner', false);
  writeSetting('spaces', [active, other]);
  writeSetting('activeSpaceId', 'space-1');
});

const BANNER = 'data:image/webp;base64,AAAA';

const active: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], bannerDataUrl: BANNER };
const other: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };

const baseProps = {
  open: true,
  activeSpace: active,
  otherSpaces: [other],
  onClose: vi.fn(),
  onHoverCopyCode: vi.fn(),
  onCopyCode: vi.fn().mockResolvedValue(true),
};

const tiles = (c: HTMLElement): HTMLElement[] =>
  Array.from(c.querySelectorAll<HTMLElement>('.space-manage-grid-card'));

describe('SpaceManagePanel: the switcher grid', () => {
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

  it('leaves the active Space out: the banner above already shows it', () => {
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
    // Dropped on the `open` flag they vanish before the box collapses: the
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

describe('SpaceManagePanel: action row and Add Space', () => {
  const noSpace = { ...baseProps, activeSpace: null, otherSpaces: [] };

  const rowLabels = (c: HTMLElement): (string | null)[] =>
    Array.from(c.querySelectorAll<HTMLButtonElement>('.space-manage-panel__actions button')).map((b) =>
      b.getAttribute('aria-label'),
    );

  const addButton = (c: HTMLElement): HTMLButtonElement =>
    c.querySelector<HTMLButtonElement>('button[aria-label="Add Space"]')!;

  it('omits the action row and the tile grid out of a Space with nothing to switch to, keeping Add Space', () => {
    const { container } = render(<SpaceManagePanel {...noSpace} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
    expect(container.querySelector('.space-manage-panel__actions')).toBeNull();
    expect(addButton(container)).not.toBeNull();
  });

  it('omits the tile grid inside a Space that is the only one stored', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} otherSpaces={[]} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
    expect(container.querySelector('.space-manage-panel__actions')).not.toBeNull();
  });

  it('shows Invite, Space Settings and Disconnect to a member', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);

    expect(rowLabels(container)).toEqual(['Invite', 'Space Settings', 'Disconnect']);
  });

  it('adds Lock for the owner, between Invite and Space Settings', () => {
    const { container } = render(
      <SpaceManagePanel {...baseProps} activeSpace={{ ...active, ownerId: 'u-me' }} />,
    );

    expect(rowLabels(container)).toEqual(['Invite', 'Lock space', 'Space Settings', 'Disconnect']);
  });

  it('toggles the lock in place without closing the panel', () => {
    const sent: unknown[] = [];
    const unsubscribe = outbox.subscribeOutbox((m) => sent.push(m));
    const onClose = vi.fn();
    const { container } = render(
      <SpaceManagePanel
        {...baseProps}
        activeSpace={{ ...active, ownerId: 'u-me' }}
        onClose={onClose}
      />,
    );

    fireEvent.click(container.querySelector('button[aria-label="Lock space"]')!);
    unsubscribe();
    expect(sent).toEqual([{ type: 'set-space-switch', name: 'locked', on: true }]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('switches to a tile\'s Space and closes the panel', () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceManagePanel {...baseProps} onClose={onClose} />);

    fireEvent.click(tiles(container)[0]);
    expect(readSetting('activeSpaceId')).toBe('space-2');
    expect(onClose).toHaveBeenCalled();
  });

  it('disconnects to the no-Space state and closes the panel', () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceManagePanel {...baseProps} onClose={onClose} />);

    fireEvent.click(container.querySelector('button[aria-label="Disconnect"]')!);
    expect(readSetting('activeSpaceId')).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a locked Space as a pressed Unlock button', () => {
    const { container } = render(
      <SpaceManagePanel
        {...baseProps}
        activeSpace={{ ...active, ownerId: 'u-me', locked: true }}
      />,
    );
    const btn = container.querySelector('button[aria-label="Unlock space"]')!;

    expect(btn.getAttribute('aria-pressed')).toBe('true');
  });

  it('opens Space setup from Add Space and closes the panel', () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceManagePanel {...baseProps} onClose={onClose} />);

    fireEvent.click(addButton(container));
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'create' });
    expect(onClose).toHaveBeenCalled();
  });

  it('puts Add Space after the tile grid', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);
    const grid = container.querySelector('.space-manage-panel__grid')!;

    expect(grid.compareDocumentPosition(addButton(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
