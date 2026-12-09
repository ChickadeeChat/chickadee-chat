// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let SpaceContextMenu: typeof import('./SpaceContextMenu').SpaceContextMenu;
let readSetting: typeof import('../../lib/settings').readSetting;
let writeSetting: typeof import('../../lib/settings').writeSetting;
let modals: typeof import('../../lib/modals');
let writeClipboard: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  writeClipboard = vi.fn().mockResolvedValue(undefined);
  window.chickadee = {
    writeClipboard,
    settings: { userId: 'u-me' },
    saveSettings: vi.fn(),
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ SpaceContextMenu } = await import('./SpaceContextMenu'));
  ({ readSetting, writeSetting } = await import('../../lib/settings'));
  modals = await import('../../lib/modals');
});

afterEach(() => {
  cleanup();
  modals.resetModals();
});

const mine: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], ownerId: 'u-me' };
const theirs: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [], ownerId: 'u-other' };

beforeEach(() => {
  writeSetting('spaces', [mine, theirs]);
  writeClipboard.mockClear();
});

const propsFor = (space: SpaceInfo) => ({
  menu: { space, x: 10, y: 20 },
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
    expect(labels(container)).toEqual(['Space Settings', 'Copy Invite Code', 'Copy Invite Message']);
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
    const { container } = render(<SpaceContextMenu {...propsFor(theirs)} />);

    fireEvent.click(itemNamed(container, 'Copy Invite Code'));
    await waitFor(() => expect(labels(container)).toContain('Copied!'));
    expect(writeClipboard).toHaveBeenCalledWith('space-2');
  });

  it('copies the invite message under its own confirmation', async () => {
    const { container } = render(<SpaceContextMenu {...propsFor(theirs)} />);

    fireEvent.click(itemNamed(container, 'Copy Invite Message'));
    await waitFor(() => expect(labels(container)).toContain('Copied!'));
    expect(labels(container)).toContain('Copy Invite Code');
    expect(writeClipboard).toHaveBeenCalledWith(expect.stringMatching(/Invite code: space-2$/));
  });

  it('closes without confirming when nothing was copied', async () => {
    const onClose = vi.fn();
    const { container } = render(<SpaceContextMenu {...propsFor(mine)} onClose={onClose} />);

    fireEvent.click(itemNamed(container, 'Copy Invite Code'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(labels(container)).not.toContain('Copied!');
    expect(writeClipboard).not.toHaveBeenCalled();
  });

  it('renders a divider before Leave Space for non-owners', () => {
    const { container: owned } = render(<SpaceContextMenu {...propsFor(mine)} />);
    expect(owned.querySelectorAll('.menu-divider').length).toBe(0);

    const { container: notOwned } = render(<SpaceContextMenu {...propsFor(theirs)} />);
    expect(notOwned.querySelectorAll('.menu-divider').length).toBe(1);
  });
});
