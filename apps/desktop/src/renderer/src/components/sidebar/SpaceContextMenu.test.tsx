// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceContextMenu: typeof import('./SpaceContextMenu').SpaceContextMenu;
let readSetting: typeof import('../../lib/settings').readSetting;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let modals: typeof import('../../lib/modals');
let outbox: typeof import('../../lib/outbox');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-me', signalingUrl: 'ws://localhost:8080' },
    saveSettings: vi.fn(),
    signalingUrl: 'ws://localhost:8080',
  } as unknown as typeof window.chickadee;
  ({ SpaceContextMenu } = await import('./SpaceContextMenu'));
  ({ readSetting, writeSetting } = await import('../../lib/settings'));
  modals = await import('../../lib/modals');
  outbox = await import('../../lib/outbox');
});

afterEach(() => {
  cleanup();
  modals.resetModals();
});

const mine: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], ownerId: 'u-me' };
const theirs: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [], ownerId: 'u-other' };

beforeEach(() => writeSetting('spaces', [mine, theirs]));

const propsFor = (space: SpaceInfo) => ({
  menu: { space, x: 10, y: 20 },
  onCopyCode: vi.fn(),
  onClose: vi.fn(),
});

const labels = (c: HTMLElement): string[] =>
  Array.from(c.querySelectorAll('.menu-item')).map((b) => b.textContent?.trim() ?? '');

const itemNamed = (c: HTMLElement, text: string): HTMLButtonElement =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
    b.textContent?.includes(text),
  )!;

describe('SpaceContextMenu', () => {
  it('omits Delete Space for owners, offering Settings and Copy', () => {
    const { container } = render(<SpaceContextMenu {...propsFor(mine)} />);
    expect(labels(container)).toEqual(['Space Settings', 'Copy Space Code']);
  });

  it('offers Leave Space when we do not own the Space', () => {
    const { container } = render(<SpaceContextMenu {...propsFor(theirs)} />);
    expect(labels(container)).toContain('Leave Space');
    expect(labels(container)).not.toContain('Delete Space');
  });

  it('arms before leaving, so one stray click cannot drop a Space', () => {
    const { container } = render(<SpaceContextMenu {...propsFor(theirs)} />);

    const leave = itemNamed(container, 'Leave Space');
    fireEvent.click(leave);
    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-1', 'space-2']);

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(leave);
    later.mockRestore();
    expect(readSetting('spaces').map((s) => s.id)).toEqual(['space-1']);
  });

  it('confirms the copy in place, since the menu outlives the click', async () => {
    const onCopyCode = vi.fn().mockResolvedValue(true);
    const { container } = render(<SpaceContextMenu {...propsFor(mine)} onCopyCode={onCopyCode} />);

    fireEvent.click(itemNamed(container, 'Copy Space Code'));
    expect(onCopyCode).toHaveBeenCalledWith('space-1');
    await waitFor(() => expect(labels(container)).toContain('Copied!'));
  });

  it('closes without confirming when nothing was copied', async () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceContextMenu {...propsFor(mine)} onCopyCode={vi.fn().mockResolvedValue(false)} onClose={onClose} />);

    fireEvent.click(itemNamed(container, 'Copy Space Code'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(labels(container)).not.toContain('Copied!');
  });

  it('renders a divider before Leave Space for non-owners', () => {
    const { container: owned } = render(<SpaceContextMenu {...propsFor(mine)} />);
    expect(owned.querySelectorAll('.menu-divider').length).toBe(0);

    const { container: notOwned } = render(<SpaceContextMenu {...propsFor(theirs)} />);
    expect(notOwned.querySelectorAll('.menu-divider').length).toBe(1);
  });

  describe('isHeader (active space header right-click)', () => {
    it('shows Space Settings, Lock space, Copy Space Code, and Add Space for owners', () => {
      const sent: unknown[] = [];
      const unsubscribe = outbox.subscribeOutbox((m) => sent.push(m));
      const onClose = vi.fn();

      const { container } = render(<SpaceContextMenu {...propsFor(mine)} isHeader onClose={onClose} />);

      expect(labels(container)).toEqual([
        'Space Settings',
        'Lock space',
        'Copy Space Code',
        'Add Space',
      ]);
      expect(container.querySelectorAll('.menu-divider').length).toBe(2);

      fireEvent.click(itemNamed(container, 'Lock space'));
      unsubscribe();
      expect(sent).toEqual([{ type: 'set-space-switch', name: 'locked', on: true }]);
      expect(onClose).toHaveBeenCalled();
    });

    it('shows Unlock space when currently locked', () => {
      const { container } = render(<SpaceContextMenu {...propsFor({ ...mine, locked: true })} isHeader />);
      expect(labels(container)).toContain('Unlock space');
    });

    it('omits Lock space and Leave Space for non-owners in header menu', () => {
      const { container } = render(<SpaceContextMenu {...propsFor(theirs)} isHeader />);
      expect(labels(container)).toEqual([
        'Space Settings',
        'Copy Space Code',
        'Add Space',
      ]);
    });

    it('opens Space setup on Add Space and closes the menu', () => {
      const onClose = vi.fn();

      const { container } = render(<SpaceContextMenu {...propsFor(mine)} isHeader onClose={onClose} />);

      fireEvent.click(itemNamed(container, 'Add Space'));
      expect(modals.readOpenModal()).toEqual({ kind: 'spaceSetup', action: 'create' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
