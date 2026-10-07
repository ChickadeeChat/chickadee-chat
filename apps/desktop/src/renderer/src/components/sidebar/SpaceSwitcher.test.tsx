// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceSwitcher: typeof import('./SpaceSwitcher').SpaceSwitcher;
let writeSetting: typeof import('../../lib/settings').writeSetting;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceSwitcher } = await import('./SpaceSwitcher'));
  ({ writeSetting } = await import('../../lib/settings'));
});

beforeEach(() => writeSetting('hideSpaceBanner', false));

afterEach(cleanup);

const lounge: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [] };

const baseProps = {
  spaces: [lounge],
  activeSpaceId: 'space-1' as string | null,
  onSelectSpace: vi.fn(),
  onCreateSpace: vi.fn(),
  onJoinSpace: vi.fn(),
  onDeleteSpace: vi.fn(),
  onSpaceSettings: vi.fn(),
  myUserId: 'u-me',
  mini: false,
  onExpand: vi.fn(),
};

const isOpen = (c: HTMLElement): boolean =>
  c.querySelector('.space-manage-panel')!.classList.contains('space-manage-panel--open');

const titleRow = (c: HTMLElement): HTMLElement => c.querySelector<HTMLElement>('.space-header__title-row')!;

/**
 * Out of a Space the menu IS the sidebar — ROOMS/USERS are hidden and picking
 * the next Space is the only step left, so it opens itself rather than leaving
 * a 40px strip the user has to discover.
 */
describe('SpaceSwitcher — the menu out of a Space', () => {
  it('opens itself on mount with no active Space', () => {
    const { container } = render(<SpaceSwitcher {...baseProps} activeSpaceId={null} />);

    expect(isOpen(container)).toBe(true);
    expect(titleRow(container).getAttribute('aria-expanded')).toBe('true');
  });

  it('opens on leaving the active Space, not just on mount', () => {
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} />);
    expect(isOpen(container)).toBe(false);

    rerender(<SpaceSwitcher {...baseProps} spaces={[]} activeSpaceId={null} />);
    expect(isOpen(container)).toBe(true);
  });

  it('still closes on demand — the reopen is per transition, not a lock', () => {
    const { container } = render(<SpaceSwitcher {...baseProps} activeSpaceId={null} />);

    fireEvent.click(titleRow(container));
    expect(isOpen(container)).toBe(false);
  });

  it('puts itself away on entering a Space, since no tile click did', () => {
    // The welcome wizard's first join: the menu opened on mount with nothing
    // stored, and the Space arrives from behind the modal.
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} spaces={[]} activeSpaceId={null} />);
    expect(isOpen(container)).toBe(true);

    rerender(<SpaceSwitcher {...baseProps} />);
    expect(isOpen(container)).toBe(false);
  });

  it('leaves the menu shut while a Space is active', () => {
    const { container } = render(<SpaceSwitcher {...baseProps} />);

    expect(isOpen(container)).toBe(false);
    fireEvent.click(titleRow(container));
    expect(isOpen(container)).toBe(true);
  });

  it('names the state in the header: a Space to pick, or none to pick from', () => {
    const { container, rerender } = render(
      <SpaceSwitcher {...baseProps} spaces={[lounge]} activeSpaceId={null} />,
    );
    expect(container.querySelector('.space-header__name')!.textContent).toBe('Select a Space');

    rerender(<SpaceSwitcher {...baseProps} spaces={[]} activeSpaceId={null} />);
    expect(container.querySelector('.space-header__name')!.textContent).toBe('Create / Join Space');

    rerender(<SpaceSwitcher {...baseProps} />);
    expect(container.querySelector('.space-header__name')!.textContent).toBe('Lounge');
  });
});

describe('SpaceSwitcher in the mini rail', () => {
  it('shows the initial and the chevron, names the Space for assistive tech, and opening it leaves the rail with the menu open', () => {
    const onExpand = vi.fn();
    const { container } = render(<SpaceSwitcher {...baseProps} mini onExpand={onExpand} />);
    expect(container.querySelector('.space-header__name')!.textContent).toBe('L');
    expect(container.querySelector('.space-header__chevron')).not.toBeNull();
    expect(titleRow(container).getAttribute('aria-label')).toBe('Lounge');

    fireEvent.click(titleRow(container));
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(isOpen(container)).toBe(true);
  });

  // The rail keeps the header's full-view height and look: the banner's slice,
  // or the plain 40px bar, never a Space-colored one.
  it('keeps the banner header, and with banners hidden the plain bar', () => {
    const bannered = { ...lounge, bannerDataUrl: 'data:image/webp;base64,AAAA' };
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} spaces={[bannered]} mini />);
    const header = container.querySelector('.sidebar__space-header')!;
    expect(header.classList.contains('sidebar__space-header--banner')).toBe(true);
    expect(container.querySelector('.sidebar__space-header-banner-img')?.getAttribute('src')).toBe(bannered.bannerDataUrl);
    expect(titleRow(container).style.getPropertyValue('--space-fill')).toBe('');
    expect(container.querySelector('.space-header__name')!.textContent).toBe('');

    act(() => writeSetting('hideSpaceBanner', true));
    rerender(<SpaceSwitcher {...baseProps} spaces={[bannered]} mini />);
    expect(header.classList.contains('sidebar__space-header--minimal')).toBe(true);
    expect(container.querySelector('.sidebar__space-header-banner-img')).toBeNull();
    expect(titleRow(container).style.getPropertyValue('--space-fill')).toBe('');
  });

  it('puts an open menu away on entering the rail', () => {
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} />);
    fireEvent.click(titleRow(container));
    expect(isOpen(container)).toBe(true);

    rerender(<SpaceSwitcher {...baseProps} mini />);
    expect(isOpen(container)).toBe(false);
  });
});
