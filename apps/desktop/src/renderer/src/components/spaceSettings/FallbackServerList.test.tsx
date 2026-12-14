// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FallbackServerList } from './FallbackServerList';
import { resetPresence, writePresence } from '../../lib/presence';
import { SpaceConnectionTab } from './SpaceConnectionTab';

afterEach(() => {
  cleanup();
  resetPresence();
});

const MANAGED_HINT = 'Managed while this PC hosts the Space · these are its addresses.';
const URLS = ['ws://203.0.113.7:28080', 'ws://192.168.2.5:28080'];

describe('FallbackServerList', () => {
  it('shows this PC\'s addresses with no controls and says why', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive writer="here" />);
    expect(screen.getByText(`1. ${URLS[0]}`)).toBeTruthy();
    expect(screen.getByText(MANAGED_HINT)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
  });

  it('keeps its controls for the owner\'s list', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive writer="owner" />);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    expect(screen.queryByText(MANAGED_HINT)).toBeNull();
  });

  it('shows the backup hosts\' list with no controls and names who sets it', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive writer="hosts" />);
    expect(screen.getByText(`1. ${URLS[0]}`)).toBeTruthy();
    expect(screen.getByText('Set by the backup hosts')).toBeTruthy();
    expect(screen.getByText("Each backup host's own addresses, in rank order.")).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
  });

  it('shows the list with no controls while connected to a backup, whose edits no member would keep', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive writer="owner" onBackup />);
    expect(screen.getByText(/Connected to a backup server/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
  });

  it('takes no fifth typed server, below what the wire carries', () => {
    const four = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'];
    render(<FallbackServerList urls={four} onChange={vi.fn()} canEdit isLive writer="owner" />);
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
    expect(screen.getByText(/Limit of 4 reached/)).toBeTruthy();
  });

  it.each([
    ['not the owner', { urls: URLS, canEdit: false, isLive: true }],
    ['offline', { urls: URLS, canEdit: true, isLive: false }],
    ['on a backup', { urls: URLS, canEdit: true, isLive: true, onBackup: true }],
    ['at the limit', { urls: ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'], canEdit: true, isLive: true }],
  ])('offers no add in its label when %s', (_case, props) => {
    render(<FallbackServerList onChange={vi.fn()} writer="owner" {...props} />);
    expect(screen.queryByText('Add a backup server')).toBeNull();
    expect(screen.getByText('Backup servers')).toBeTruthy();
  });
});

describe('SpaceConnectionTab: hosted', () => {
  const tab = (hosted: boolean) => (
    <SpaceConnectionTab
      space={{ id: 's', name: 'Den', rooms: [], fallbackSignalingUrls: URLS, ...(hosted ? { hosted: true } : {}) }}
      isOwner
      isLive
      isActive={false}
    />
  );

  // Connected to the Space's own host, so the list is not read-only as on a backup server.
  beforeEach(() => writePresence((s) => ({ ...s, endpoint: URLS[0]! })));

  it('manages the backup list while this PC hosts the Space', () => {
    render(tab(true));
    expect(screen.getByText(MANAGED_HINT)).toBeTruthy();
    expect(screen.getByText("This PC's addresses")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('leaves it editable for any other Space', () => {
    render(tab(false));
    expect(screen.queryByText(MANAGED_HINT)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
  });
});
