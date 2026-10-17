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
  onDeleteSpace: vi.fn(),
  myUserId: 'u-me',
  mini: false,
  onExpand: vi.fn(),
};

const isOpen = (c: HTMLElement): boolean =>
  c.querySelector('.space-manage-panel')!.classList.contains('space-manage-panel--open');

const titleRow = (c: HTMLElement): HTMLElement => c.querySelector<HTMLElement>('.space-header__title-row')!;

describe('SpaceSwitcher: the menu inside a Space', () => {
  it('leaves the menu shut until the title row is clicked, and names the Space', () => {
    const { container } = render(<SpaceSwitcher {...baseProps} />);

    expect(isOpen(container)).toBe(false);
    expect(container.querySelector('.space-header__name')!.textContent).toBe('Lounge');
    fireEvent.click(titleRow(container));
    expect(isOpen(container)).toBe(true);
  });

  it('puts the menu away when a modal opens from it', async () => {
    const { openModal, closeModal } = await import('../../lib/modals');
    const { container } = render(<SpaceSwitcher {...baseProps} />);
    fireEvent.click(titleRow(container));
    act(() => openModal({ kind: 'spaceSettings', spaceId: 'space-1' }));
    expect(isOpen(container)).toBe(false);
    act(() => closeModal());
  });
});
describe('SpaceSwitcher in the mini rail', () => {
  it('shows neither name nor chevron, names the Space for assistive tech, and opening it leaves the rail with the menu open', () => {
    const onExpand = vi.fn();
    const { container } = render(<SpaceSwitcher {...baseProps} mini onExpand={onExpand} />);
    expect(container.querySelector('.space-header__name')).toBeNull();
    expect(container.querySelector('.space-header__chevron')).toBeNull();
    expect(titleRow(container).getAttribute('aria-label')).toBe('Lounge');

    fireEvent.click(titleRow(container));
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(isOpen(container)).toBe(true);
  });

  // The rail's square keeps the header's look: the banner's slice, or the plain bar.
  it('keeps the banner header, and with banners hidden the plain bar', () => {
    const bannered = { ...lounge, bannerDataUrl: 'data:image/webp;base64,AAAA' };
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} spaces={[bannered]} mini />);
    const header = container.querySelector('.sidebar__space-header')!;
    expect(header.classList.contains('sidebar__space-header--mini')).toBe(true);
    expect(header.classList.contains('sidebar__space-header--banner')).toBe(true);
    expect(container.querySelector('.sidebar__space-header-banner-img')?.getAttribute('src')).toBe(bannered.bannerDataUrl);

    act(() => writeSetting('hideSpaceBanner', true));
    rerender(<SpaceSwitcher {...baseProps} spaces={[bannered]} mini />);
    expect(header.classList.contains('sidebar__space-header--minimal')).toBe(true);
    expect(container.querySelector('.sidebar__space-header-banner-img')).toBeNull();
  });

  it('puts an open menu away on entering the rail', () => {
    const { container, rerender } = render(<SpaceSwitcher {...baseProps} />);
    fireEvent.click(titleRow(container));
    expect(isOpen(container)).toBe(true);

    rerender(<SpaceSwitcher {...baseProps} mini />);
    expect(isOpen(container)).toBe(false);
  });
});
