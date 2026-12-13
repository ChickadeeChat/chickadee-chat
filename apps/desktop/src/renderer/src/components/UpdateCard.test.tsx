// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { readOpenModal, resetModals } from '../lib/modals';

// The update store subscribes at import: the push listener is caught here, and each test pushes its own snapshot.
const bridge = vi.hoisted(() => {
  const held: { push?: (s: UpdateSnapshot) => void } = {};
  window.chickadee = {
    update: {
      onChanged: (l: (s: UpdateSnapshot) => void) => {
        held.push = l;
        return () => {};
      },
      state: () => Promise.resolve(null),
      download: vi.fn(),
      install: vi.fn(),
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  return held;
});
import { UpdateCard } from './UpdateCard';

const push = (patch: Partial<UpdateSnapshot> = {}): void =>
  act(() => bridge.push!({ status: 'downloaded', version: '1.0.0', releaseNotes: null, error: null, ...patch }));

afterEach(() => {
  cleanup();
  resetModals();
});

describe('UpdateCard', () => {
  it('shows the downloaded update with Restart & Update', () => {
    push();
    render(<UpdateCard />);

    expect(screen.getByText('Update ready · v1.0.0')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restart & Update' }));
    expect(window.chickadee!.update.install).toHaveBeenCalledTimes(1);
  });

  it('shows nothing until the update has downloaded', () => {
    push({ status: 'downloading' });
    const { container } = render(<UpdateCard />);

    expect(container.firstChild).toBeNull();
  });

  it('offers Later, which keeps the update for the next quit', () => {
    push({ status: 'available' });
    push();
    render(<UpdateCard />);

    const later = screen.getByRole('button', { name: 'Later' });
    expect(later.getAttribute('title')).toBe('Later · installs when you quit');
    fireEvent.click(later);
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('offers no See changes without release notes', () => {
    push({ status: 'available' });
    push();
    render(<UpdateCard />);

    expect(screen.queryByRole('button', { name: 'See changes' })).toBeNull();
  });

  it('links the notes in About instead of listing them', () => {
    push({ status: 'available' });
    push({ releaseNotes: '## [1.0.0]\n\n- New thing' });
    render(<UpdateCard />);

    expect(screen.queryByText('New thing')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'See changes' }));
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
    expect(readOpenModal()).toEqual({ kind: 'about', tab: 'about', section: 'about-whats-new' });
  });
});
