// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { withFingerprint, type SpaceInfo, type SpaceLedger } from '@chickadee/shared';

const SERVERS = vi.hoisted(() => [
  { name: 'Alpha', url: 'wss://alpha.example', backups: ['wss://alpha-b.example'] },
  { name: 'Beta', url: 'wss://beta.example', backups: [] as string[] },
]);

const communityServers = vi.hoisted(() => vi.fn(async () => SERVERS));

vi.hoisted(() => {
  (window as unknown as { chickadee: unknown }).chickadee = {
    communityListHost: 'list.example',
    communityServers,
  };
});

import { SpaceConnectionTab } from './SpaceConnectionTab';
import { resetCommunityServers } from '../../lib/communityServers';
import { readOpenModal, resetModals } from '../../lib/modals';
import type { SeenPeer, SeenSpacePresence } from '../../lib/peerBoxes';
import { resetPresence, writePresence } from '../../lib/presence';
import { writeGrant, writePrimary, writeRevoke } from '../../lib/spaceLedger';
import { readSetting, writeSetting } from '../../lib/settings';

vi.mock('../../lib/spaceLedger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/spaceLedger')>()),
  writeGrant: vi.fn(),
  writePrimary: vi.fn(),
  writeRevoke: vi.fn(),
}));

afterEach(() => {
  cleanup();
  resetModals();
  vi.clearAllMocks();
});

const FRESH = 'Members follow once they paste a fresh code.';

function setup(extra: Partial<SpaceInfo> = {}, isActive = false, isOwner = true) {
  const space: SpaceInfo = { id: 's', name: 'Den', rooms: [], ...extra };
  writeSetting('spaces', [space]);
  render(<SpaceConnectionTab space={space} isOwner={isOwner} isLive isActive={isActive} />);
  return { space, saved: (): SpaceInfo | undefined => readSetting('spaces')[0] };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('SpaceConnectionTab: status', () => {
  it('has no Status card for a Space that is neither active nor hosted', () => {
    setup();
    expect(screen.queryByText('Status')).toBeNull();
  });

  it('shows the signaling server row for the active Space', () => {
    setup({ customSignalingUrl: 'wss://alpha.example' }, true);
    expect(screen.getByText('Status')).toBeTruthy();
    expect(screen.getByText('Signaling server')).toBeTruthy();
    expect(screen.queryByText('Hosting settings')).toBeNull();
  });

  it('opens Settings on the Hosting card from a hosted Space', () => {
    setup({ hosted: true });
    expect(screen.queryByText('Signaling server')).toBeNull();
    click('Open');
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'connection', section: 'section-connection-host' });
  });
});

describe('SpaceConnectionTab: backup hosts', () => {
  const OWNER = 'A'.repeat(43);
  const ME = 'M'.repeat(43);
  const OTHER = 'O'.repeat(43);
  const MY_FP = 'F'.repeat(43);
  const HOST_FP = 'H'.repeat(43);
  const PIN = withFingerprint('wss://host.example:28080', HOST_FP);

  beforeEach(() => {
    resetPresence();
    writeSetting('userId', ME);
    writeSetting('hostTls', { ...readSetting('hostTls'), fp: MY_FP });
  });

  const member = (extra: Partial<SpaceInfo> = {}) => setup({ ownerId: OWNER, customSignalingUrl: PIN, ...extra }, false, false);
  const ledger = (hosts: SpaceLedger['hosts']): SpaceLedger => ({ gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 'x' });
  const offer = (userId: string, name: string, hostFp: string, leftAt?: number) =>
    ({ peer: { id: `s-${userId}`, userId, displayName: name, hostFp, opened: { name: true } } as unknown as SeenPeer, roomId: null, leftAt }) as SeenSpacePresence;
  const present = (...entries: SeenSpacePresence[]) => writePresence((s) => ({ ...s, spacePresence: entries }));

  it('links to the Hosting card once the owner allows this PC, not before', () => {
    member({ backupHost: true });
    expect(screen.queryByText('Hosting settings')).toBeNull();
    cleanup();
    member({ backupHost: true, ledger: ledger([{ userId: OWNER, fp: HOST_FP }, { userId: ME, fp: MY_FP }]) });
    expect(screen.getByText('Hosting settings')).toBeTruthy();
  });

  it('lets a member offer, and says whether the owner has allowed it', () => {
    const { saved } = member();
    expect(screen.getByText('Your PC keeps it open while its host is away.')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Back up this Space here' }));
    expect(saved()?.backupHost).toBe(true);
    cleanup();
    member({ backupHost: true });
    expect(screen.getByText('Waiting for the owner')).toBeTruthy();
    cleanup();
    member({ backupHost: true, ledger: ledger([{ userId: OWNER, fp: HOST_FP }, { userId: ME, fp: MY_FP }]) });
    expect(screen.getByText('Allowed · keep Chickadee running')).toBeTruthy();
  });

  it('shows an owner an offer to allow and a granted host to remove', () => {
    writeSetting('userId', OWNER);
    present(offer(OTHER, 'Robin', 'R'.repeat(43)), offer(ME, 'Sam', MY_FP));
    setup({ ownerId: OWNER, hosted: true, ledger: ledger([{ userId: OWNER, fp: HOST_FP }, { userId: ME, fp: MY_FP }]) });
    expect(screen.getByText('Sam')).toBeTruthy();
    // A second press inside 300 ms reads as a double-click and is ignored.
    vi.useFakeTimers({ toFake: ['Date'] });
    const confirm = (name: string): void => {
      fireEvent.click(screen.getByRole('button', { name }));
      vi.setSystemTime(Date.now() + 400);
      fireEvent.click(screen.getByRole('button', { name: `${name}?` }));
    };
    confirm('Remove');
    expect(writeRevoke).toHaveBeenCalledWith(ME);
    confirm('Allow');
    vi.useRealTimers();
    expect(writeGrant).toHaveBeenCalledWith(OTHER, 'R'.repeat(43));
  });

  it('ranks the granted hosts, marks the primary and lets the owner promote one that is online with an address', () => {
    writeSetting('userId', OWNER);
    const box = { userId: ME, fp: MY_FP };
    const boxAddress = withFingerprint('wss://192.168.1.7:28080', MY_FP);
    const hosts = [{ userId: OWNER, fp: HOST_FP }, box];
    const props = { ownerId: OWNER, hosted: true as const, ledger: ledger(hosts), fallbackSignalingUrls: [boxAddress] };
    present();
    setup(props);
    expect(screen.getByText('Backup servers')).toBeTruthy();
    expect(screen.queryByText("This PC's addresses")).toBeNull();
    // The Where it lives option and this PC's own row.
    expect(screen.getAllByText('This PC')).toHaveLength(2);
    expect(screen.getByText('Primary')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Make primary' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Open Chickadee on that PC first')).toBeTruthy();
    cleanup();

    present(offer(ME, 'Sam', MY_FP));
    setup(props);
    vi.useFakeTimers({ toFake: ['Date'] });
    fireEvent.click(screen.getByRole('button', { name: 'Make primary' }));
    vi.setSystemTime(Date.now() + 400);
    fireEvent.click(screen.getByRole('button', { name: 'Make primary?' }));
    vi.useRealTimers();
    expect(writePrimary).toHaveBeenCalledWith(ME);
    cleanup();

    setup({ ...props, ledger: ledger([box, hosts[0]!]) });
    expect(screen.getByRole('button', { name: 'Make primary' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeTruthy();
  });

  it('disables Allow when the list is full, and says what the card is for when there is nothing to list', () => {
    writeSetting('userId', OWNER);
    present(offer(OTHER, 'Robin', 'R'.repeat(43)));
    const full = [OWNER, 'B'.repeat(43), 'C'.repeat(43), 'D'.repeat(43)].map((userId) => ({ userId, fp: HOST_FP }));
    setup({ ownerId: OWNER, hosted: true, ledger: ledger(full) });
    expect((screen.getByRole('button', { name: 'Allow' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('At most 3 backup hosts')).toBeTruthy();
    cleanup();
    present();
    setup({ ownerId: OWNER, hosted: true });
    expect(screen.getByText('Members can offer in their Space Settings.')).toBeTruthy();
  });

  it('is absent for a Space not hosted on a PC', () => {
    setup({ ownerId: OWNER });
    expect(screen.queryByText('Backup hosts')).toBeNull();
    cleanup();
    member({ customSignalingUrl: 'wss://plain.example' });
    expect(screen.queryByText('Backup hosts')).toBeNull();
  });
});

describe('SpaceConnectionTab: where it lives', () => {
  it('hosting here says to paste a fresh code', async () => {
    const { saved } = setup({ customSignalingUrl: 'wss://alpha.example' });
    await screen.findByText('Alpha');
    expect(screen.getByRole('button', { name: 'Community' }).className).toContain('seg-btn--active');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
    click('This PC');
    expect(saved()).toMatchObject({ hosted: true });
    expect(saved()).not.toHaveProperty('customSignalingUrl');
    expect(screen.getByText(FRESH)).toBeTruthy();
  });

  it('shows a Space pinned to a listed server as Community with that entry selected', async () => {
    setup({ customSignalingUrl: 'wss://alpha.example' });
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Community' }).className).toContain('seg-btn--active');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
  });

  it('shows a Space pinned to an unlisted server as Custom', async () => {
    setup({ customSignalingUrl: 'wss://own.example' });
    expect(screen.getByRole('button', { name: 'Custom' }).className).toContain('seg-btn--active');
  });

  it('moves nothing on a click of Community, then pins the entry picked and its backups', async () => {
    const { space, saved } = setup({ hosted: true });
    click('Community');
    expect(saved()).toEqual(space);
    fireEvent.click(await screen.findByRole('button', { name: 'Pick a server' }));
    fireEvent.click(screen.getByRole('button', { name: /Alpha/ }));
    expect(saved()).toMatchObject({ customSignalingUrl: 'wss://alpha.example', fallbackSignalingUrls: ['wss://alpha-b.example'] });
    expect(saved()).not.toHaveProperty('hosted');
    expect(screen.getByText(FRESH)).toBeTruthy();
  });

  it('pins another entry from a Space already on Community', async () => {
    const { saved } = setup({ customSignalingUrl: 'wss://alpha.example' });
    fireEvent.click(await screen.findByText('Alpha'));
    fireEvent.click(screen.getByRole('button', { name: /Beta/ }));
    expect(saved()).toMatchObject({ customSignalingUrl: 'wss://beta.example', fallbackSignalingUrls: [] });
  });

  it('opens the address field for Custom and the Custom field saves through setSpaceServer', () => {
    const { space, saved } = setup({ hosted: true });
    click('Custom');
    expect(saved()).toEqual(space);
    const input = screen.getByLabelText('Signaling server URL');
    fireEvent.change(input, { target: { value: 'wss://own.example' } });
    fireEvent.blur(input);
    expect(saved()).toMatchObject({ customSignalingUrl: 'wss://own.example' });
    expect(saved()).not.toHaveProperty('hosted');
    expect(screen.getByText(FRESH)).toBeTruthy();
  });

  it('a Space with no server selects no segment and hints No server yet', () => {
    setup();
    for (const name of ['This PC', 'Community', 'Custom']) expect(screen.getByRole('button', { name }).className).not.toContain('seg-btn--active');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
    expect(screen.getByText('No server yet')).toBeTruthy();
  });

  it('does nothing when the active option is clicked, or when Custom is closed back to where the Space is', () => {
    const { space, saved } = setup({ customSignalingUrl: 'wss://own.example' });
    click('Custom');
    click('Community');
    click('Custom');
    expect(screen.getByLabelText('Signaling server URL')).toBeTruthy();
    expect(saved()).toEqual(space);
    expect(screen.queryByText(FRESH)).toBeNull();
  });

  it('reverts a cleared Custom address rather than moving the Space to the default', () => {
    const { space, saved } = setup({ customSignalingUrl: 'wss://own.example' });
    const input = screen.getByLabelText('Signaling server URL') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(saved()).toEqual(space);
    expect(input.value).toBe('wss://own.example');
  });

  it('shows the join secret on a community Space only when one is saved', async () => {
    const pin = 'wss://alpha.example';
    setup({ customSignalingUrl: pin, joinSecret: 'hunter2' });
    await screen.findByText('Alpha');
    expect(screen.getByLabelText('Join secret')).toBeTruthy();
    cleanup();
    setup({ customSignalingUrl: pin });
    await screen.findByText('Alpha');
    expect(screen.queryByLabelText('Join secret')).toBeNull();
  });

  it('hides the join secret for an address naming a certificate, even with one saved', () => {
    const pc = `wss://192.168.2.5:28080/?fp=${'A'.repeat(43)}`;
    for (const joinSecret of [undefined, 'hunter2']) {
      setup({ customSignalingUrl: pc, joinSecret });
      expect(screen.getByLabelText('Signaling server URL')).toBeTruthy();
      expect(screen.queryByLabelText('Join secret')).toBeNull();
      cleanup();
    }
  });

  it('never asks main for the list of a hosted Space', () => {
    resetCommunityServers();
    setup({ hosted: true });
    expect(communityServers).not.toHaveBeenCalled();
  });

  it('shows no field and no segment for a pinned Space while the list has not answered', () => {
    resetCommunityServers();
    communityServers.mockImplementationOnce(() => new Promise(() => {}));
    setup({ customSignalingUrl: 'wss://alpha.example' });
    expect(communityServers).toHaveBeenCalledTimes(1);
    for (const name of ['This PC', 'Community', 'Custom']) expect(screen.getByRole('button', { name }).className).not.toContain('seg-btn--active');
    expect(screen.queryByLabelText('Signaling server URL')).toBeNull();
    expect(screen.queryByText('No server yet')).toBeNull();
    resetCommunityServers();
  });
});
