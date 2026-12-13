// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
// The Privacy tab reads the config at import, before any beforeEach.
// The update store subscribes at import: the push listener is caught here, and each test pushes its own snapshot.
const bridge = vi.hoisted(() => {
  const held: { push?: (s: UpdateSnapshot) => void } = {};
  window.chickadee = {
    updateHost: 'updates.example.com',
    reportHost: 'reports.example.com',
    update: {
      onChanged: (l: (s: UpdateSnapshot) => void) => {
        held.push = l;
        return () => {};
      },
      state: () => Promise.resolve(null),
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  return held;
});
import { SOURCE_URL } from '@chickadee/shared';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { AboutModal } from './AboutModal';
import { readOpenModal, resetModals } from '../lib/modals';

beforeAll(() => {
  globalThis.IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver;
});

const push = (patch: Partial<UpdateSnapshot> = {}): void =>
  act(() => bridge.push!({ status: 'not-available', version: null, releaseNotes: null, error: null, ...patch }));

describe('AboutModal', () => {
  beforeEach(() => {
    window.chickadee = {
      updateHost: 'updates.example.com',
      update: { check: vi.fn(), download: vi.fn(), install: vi.fn() },
    } satisfies BridgeStub as unknown as typeof window.chickadee;
    push();
  });
  afterEach(() => {
    cleanup();
    resetModals();
  });

  const baseProps = { onClose: vi.fn() };
  const update = (): NonNullable<NonNullable<typeof window.chickadee>['update']> => window.chickadee!.update;

  it('renders About tab by default with app information', () => {
    render(<AboutModal {...baseProps} />);

    expect(screen.getByText('CHICKADEE CHAT')).toBeDefined();
    expect(screen.getByText('Chickadee Chat')).toBeDefined();
    expect(screen.getByText('Check for Updates')).toBeDefined();
    expect(screen.getByText('A lightweight peer-to-peer chat app for friends.')).toBeDefined();
    expect(screen.getByText("You're up to date.")).toBeDefined();
    expect(screen.getByRole('button', { name: 'Close settings' })).toBeDefined();
  });

  it('switches to Help tab on click', () => {
    render(<AboutModal {...baseProps} />);

    const helpTab = screen.getByRole('button', { name: 'Help' });
    fireEvent.click(helpTab);

    expect(screen.getByRole('heading', { level: 3, name: 'Getting started' })).toBeDefined();
    expect(screen.getByText('Ctrl+F')).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'How Chickadee works' })).toBeNull();
  });

  it('shows the data facts on the Privacy tab', () => {
    render(<AboutModal {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));

    expect(screen.getByRole('heading', { level: 3, name: 'Who sees what' })).toBeDefined();
    expect(screen.getByText('No analytics')).toBeDefined();
  });

  it('opens the report dialog from the Privacy tab', () => {
    render(<AboutModal {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));

    expect(readOpenModal()).toEqual({ kind: 'report' });
  });

  it('lists the active tab’s sections in the sidebar', () => {
    render(<AboutModal {...baseProps} />);
    expect(screen.getByRole('button', { name: 'Version & updates' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Voice' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Help' }));

    expect(screen.getByRole('button', { name: 'Voice' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Shortcuts' })).toBeDefined();
  });

  it('switches to Legal tab on click', () => {
    render(<AboutModal {...baseProps} />);

    const legalTab = screen.getByRole('button', { name: 'Legal' });
    fireEvent.click(legalTab);

    expect(screen.getByText(/Licensed under the GNU AGPL, version 3 only; provided as is, without warranty/)).toBeDefined();
    expect(screen.getByText(/Chickadee Chat is built with the following open-source software/)).toBeDefined();
  });

  it('links the app source from the Legal licence card', () => {
    render(<AboutModal {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Legal' }));

    const links = screen.getAllByRole('link', { name: 'Source' });
    expect(links[0]!.getAttribute('href')).toBe(SOURCE_URL);
  });

  it('opens the full notices from the Legal tab', () => {
    const openNotices = vi.fn();
    window.chickadee = { openNotices, update: window.chickadee!.update } satisfies BridgeStub as unknown as typeof window.chickadee;
    render(<AboutModal {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Legal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open full notices' }));

    expect(openNotices).toHaveBeenCalledTimes(1);
  });

  it('opens Settings on the profile tab when the Settings button is clicked', () => {
    render(<AboutModal {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'profile' });
  });

  it('checks for updates on clicking the update button', () => {
    render(<AboutModal {...baseProps} />);

    const updateBtn = screen.getByRole('button', { name: 'Check for Updates' });
    fireEvent.click(updateBtn);

    expect(update().check).toHaveBeenCalledTimes(1);
  });

  it('offers Restart & Update once the update has downloaded', () => {
    push({ status: 'downloaded', version: '1.2.3' });
    render(<AboutModal {...baseProps} />);

    expect(screen.getByText('Update ready · v1.2.3')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Restart & Update' }));
    expect(update().install).toHaveBeenCalledTimes(1);
  });

  it('puts the downloaded release on top of What\'s new, marked Ready to install', () => {
    push({ status: 'downloaded', version: '9.9.9', releaseNotes: '## 9.9.9\n\n- Pending change' });
    render(<AboutModal {...baseProps} />);

    expect(screen.getByText('9.9.9')).toBeDefined();
    expect(screen.getByText('Ready to install')).toBeDefined();
    expect(screen.getByText('Pending change')).toBeDefined();
  });

  it('leaves the feed notes out of What\'s new unless the update has downloaded', () => {
    push({ releaseNotes: '## 9.9.9\n\n- Pending change' });
    render(<AboutModal {...baseProps} />);

    expect(screen.queryByText('Pending change')).toBeNull();
  });

  it('offers Download now, not an install, for an update still waiting to download', () => {
    push({ status: 'available', version: '1.2.3' });
    render(<AboutModal {...baseProps} />);

    expect(screen.getByText('Update available · v1.2.3')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Restart & Update' })).toBeNull();
    // An update found outside a room already asked main to download.
    vi.mocked(update().download).mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Download now' }));
    expect(update().download).toHaveBeenCalledTimes(1);
  });

  it('shows no Restart & Update button when up to date', () => {
    render(<AboutModal {...baseProps} />);

    expect(screen.queryByRole('button', { name: 'Restart & Update' })).toBeNull();
  });

  it('hides the update button when the build has no update feed', () => {
    window.chickadee = { updateHost: '', update: window.chickadee!.update } satisfies BridgeStub as unknown as typeof window.chickadee;
    render(<AboutModal {...baseProps} />);

    expect(screen.queryByRole('button', { name: 'Check for Updates' })).toBeNull();
  });

  it('calls onClose when Escape key is pressed', () => {
    const onClose = vi.fn();
    render(<AboutModal {...baseProps} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
