// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceManagePanel: typeof import('./SpaceManagePanel').SpaceManagePanel;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let readSetting: typeof import('../../lib/settings').readSetting;
let ledger: typeof import('../../lib/spaceLedger');
let modals: typeof import('../../lib/modals');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me' },
    saveSettings: vi.fn(),
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ SpaceManagePanel } = await import('./SpaceManagePanel'));
  ({ writeSetting, readSetting } = await import('../../lib/settings'));
  ledger = await import('../../lib/spaceLedger');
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

  it('drops the tiles as the menu closes', () => {
    const { container, rerender } = render(<SpaceManagePanel {...baseProps} />);

    rerender(<SpaceManagePanel {...baseProps} open={false} />);

    expect(container.querySelector('.space-manage-panel__grid')).toBeNull();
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

    expect(rowLabels(container)).toEqual(['Invite', 'More invite options', 'Space Settings', 'Disconnect']);
  });

  it('copies the code bare from Invite and the message from its dropdown', () => {
    const onCopyCode = vi.fn().mockResolvedValue(true);
    const { container, getByText } = render(<SpaceManagePanel {...baseProps} onCopyCode={onCopyCode} />);
    const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

    fireEvent.click(button('Invite'));
    expect(onCopyCode).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(button('More invite options'));
    expect(container.querySelector('.ctx-menu')).not.toBeNull();
    fireEvent.click(getByText('Copy Invite Message'));
    expect(onCopyCode).toHaveBeenLastCalledWith(true);
    expect(container.querySelector('.ctx-menu')).toBeNull();
  });

  it('adds Lock for the owner, between Invite and Space Settings', () => {
    const { container } = render(
      <SpaceManagePanel {...baseProps} activeSpace={{ ...active, ownerId: 'u-me' }} />,
    );

    expect(rowLabels(container)).toEqual(['Invite', 'More invite options', 'Lock space', 'Space Settings', 'Disconnect']);
  });

  it('toggles the lock in place without closing the panel', () => {
    const write = vi.spyOn(ledger, 'writeLedger').mockImplementation(() => {});
    const onClose = vi.fn();
    const { container } = render(
      <SpaceManagePanel
        {...baseProps}
        activeSpace={{ ...active, ownerId: 'u-me' }}
        onClose={onClose}
      />,
    );

    fireEvent.click(container.querySelector('button[aria-label="Lock space"]')!);
    const change = write.mock.calls[0]![0];
    write.mockRestore();
    expect(change({ hosts: [], bans: [], switches: {} })?.switches.locked).toBe(true);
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
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'join' });
    expect(onClose).toHaveBeenCalled();
  });

  it('puts Add Space after the tile grid', () => {
    const { container } = render(<SpaceManagePanel {...baseProps} />);
    const grid = container.querySelector('.space-manage-panel__grid')!;

    expect(grid.compareDocumentPosition(addButton(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
