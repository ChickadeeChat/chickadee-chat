// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FallbackServerList } from './FallbackServerList';
import { SpaceConnectionTab } from './SpaceConnectionTab';

afterEach(cleanup);

const MANAGED_HINT = 'Managed while this PC hosts the Space · these are its addresses.';
const URLS = ['ws://203.0.113.7:28080', 'ws://192.168.2.5:28080'];

describe('FallbackServerList: managed', () => {
  it('shows the list with no controls and says why', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive managed />);
    expect(screen.getByText(`1. ${URLS[0]}`)).toBeTruthy();
    expect(screen.getByText(MANAGED_HINT)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
  });

  it('keeps its controls when not managed', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive />);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
    expect(screen.queryByText(MANAGED_HINT)).toBeNull();
  });

  it('shows the list with no controls while connected to a backup, whose edits no member would keep', () => {
    render(<FallbackServerList urls={URLS} onChange={vi.fn()} canEdit isLive onBackup />);
    expect(screen.getByText(/Connected to a backup server/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
  });

  it('takes no fifth typed server, below what the wire carries', () => {
    const four = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'];
    render(<FallbackServerList urls={four} onChange={vi.fn()} canEdit isLive />);
    expect(screen.queryByLabelText('Backup signaling server')).toBeNull();
    expect(screen.getByText(/Limit of 4 reached/)).toBeTruthy();
  });
});

describe('SpaceConnectionTab: hosted', () => {
  const tab = (hosted: boolean) => (
    <SpaceConnectionTab
      space={{ id: 's', name: 'Den', rooms: [], fallbackSignalingUrls: URLS, ...(hosted ? { hosted: true } : {}) }}
      isOwner
      isLive
      isActive={false}
      onEdit={vi.fn()}
      onSetServer={vi.fn()}
      onSaveFallbacks={vi.fn()}
      onSetBackupHost={vi.fn()}
      onAllow={vi.fn()}
      onMakePrimary={vi.fn()}
      onRemove={vi.fn()}
    />
  );

  it('manages the backup list while this PC hosts the Space', () => {
    render(tab(true));
    expect(screen.getByText(MANAGED_HINT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('leaves it editable for any other Space', () => {
    render(tab(false));
    expect(screen.queryByText(MANAGED_HINT)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
  });
});
