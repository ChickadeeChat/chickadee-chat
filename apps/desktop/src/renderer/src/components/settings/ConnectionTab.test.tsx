// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readOpenModal, resetModals } from '../../lib/modals';
import { resetNatCheck } from '../../lib/natCheck';
import { resetPresence, writePresence } from '../../lib/presence';
import { readSetting, writeSettings } from '../../lib/settings';
import type { LocalSignalingStatus } from '../../../../ipc/channels';
import { ConnectionTab } from './ConnectionTab';

const bridge = vi.hoisted(() => {
  const state = { status: { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null } as LocalSignalingStatus };
  window.chickadee = {
    localSignaling: { status: async () => state.status, onStatus: () => () => {}, claimServedRecords: async () => [], onServedSnapshots: () => () => {} },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  return state;
});

// jsdom has no RTCPeerConnection: gathering yields one reflexive candidate, so the check reads open.
vi.mock('../../lib/natCheck', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/natCheck')>();
  class FakePc {
    onicecandidate: ((e: { candidate: object | null }) => void) | null = null;
    createDataChannel(): void {}
    async createOffer(): Promise<object> {
      return {};
    }
    async setLocalDescription(): Promise<void> {
      queueMicrotask(() => {
        this.onicecandidate?.({ candidate: { type: 'srflx', protocol: 'udp', port: 50000, relatedPort: 50000 } });
        this.onicecandidate?.({ candidate: null });
      });
    }
    close(): void {}
  }
  return { ...real, checkNetwork: () => real.checkNetwork([{ urls: 'stun:a' }], FakePc as unknown as typeof RTCPeerConnection) };
});

afterEach(() => {
  cleanup();
  resetNatCheck();
  resetModals();
});

beforeEach(() => {
  resetPresence();
  writeSettings({
    activeSpaceId: 'space-1',
    spaces: [
      { id: 'space-1', name: 'Lounge', rooms: [], customSignalingUrl: 'wss://default.example', fallbackSignalingUrls: ['wss://b.example'] },
      { id: 'space-2', name: 'Other', rooms: [] },
    ],
  });
});

describe('ConnectionTab', () => {
  it('opens the active Space\'s Space Settings on Connection, where its backup servers are edited', () => {
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Space Settings' }));
    expect(readOpenModal()).toEqual({ kind: 'spaceSettings', spaceId: 'space-1', tab: 'connection' });
  });

  it('reports the live connection from presence', () => {
    act(() => writePresence((s) => ({ ...s, status: 'connected', endpoint: 'wss://a.example', usingFallback: false })));
    render(<ConnectionTab />);
    expect(screen.getByText('Connected to a.example')).toBeTruthy();
  });

  it('names the member whose PC is the backup host the connection is on', () => {
    const FP = 'A'.repeat(43);
    const owner = 'o'.repeat(43);
    const space = { id: 'space-1', name: 'Lounge', rooms: [], ledger: { gen: 0, rev: 1, hosts: [{ userId: owner, fp: FP }], bans: [], switches: {}, sig: 'x' } };
    writeSettings({ spaces: [space] });
    act(() =>
      writePresence((s) => ({
        ...s,
        status: 'connected',
        endpoint: `wss://192.168.2.5:1/?fp=${FP}`,
        usingFallback: true,
        spacePresence: [{ peer: { id: 'p1', userId: owner, displayName: 'Ada' }, roomId: null }] as unknown as typeof s.spacePresence,
      })),
    );
    render(<ConnectionTab />);
    expect(screen.getByText('On backup host · Ada')).toBeTruthy();
  });

  it('names this PC when the backup host the connection fell back to is its own server', () => {
    const own = 'F'.repeat(43);
    const owner = 'o'.repeat(43);
    const ledger = { gen: 0, rev: 1, hosts: [{ userId: 'b'.repeat(43), fp: 'A'.repeat(43) }, { userId: owner, fp: own }], bans: [], switches: {}, sig: 'x' };
    writeSettings({ hostTls: { cert: 'C', key: 'K', fp: own }, userId: owner, spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], hosted: true, ledger }] });
    act(() =>
      writePresence((s) => ({
        ...s,
        status: 'connected',
        endpoint: `wss://127.0.0.1:1/?fp=${own}`,
        usingFallback: true,
        spacePresence: [{ peer: { id: 'p1', userId: owner, displayName: 'Ada' }, roomId: null }] as unknown as typeof s.spacePresence,
      })),
    );
    render(<ConnectionTab />);
    expect(screen.getByText('On backup host · This PC')).toBeTruthy();
  });

  it('says a hosted Space is on a member\'s host while the connection is on that PC, and on this PC otherwise', () => {
    const own = 'F'.repeat(43);
    const FP = 'A'.repeat(43);
    const owner = 'o'.repeat(43);
    const box = 'b'.repeat(43);
    const ledger = { gen: 0, rev: 1, hosts: [{ userId: box, fp: FP }, { userId: owner, fp: own }], bans: [], switches: {}, sig: 'x' };
    writeSettings({ hostTls: { cert: 'C', key: 'K', fp: own }, userId: owner, spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], hosted: true, ledger }] });
    const connect = (endpoint: string): void =>
      act(() =>
        writePresence((s) => ({
          ...s,
          status: 'connected',
          endpoint,
          spacePresence: [{ peer: { id: 'p1', userId: box, displayName: 'Ada' }, roomId: null }] as unknown as typeof s.spacePresence,
        })),
      );
    connect(`wss://192.168.2.5:1/?fp=${FP}`);
    const { unmount } = render(<ConnectionTab />);
    expect(screen.getByText('On host · Ada')).toBeTruthy();
    expect(screen.getByText('Lounge (backup)')).toBeTruthy();
    unmount();
    connect(`wss://127.0.0.1:1/?fp=${own}`);
    render(<ConnectionTab />);
    expect(screen.getByText('Hosted on this PC. Calls, video, and files stream directly between peers.')).toBeTruthy();
  });

  it('shows the server source link only when the server sent one', () => {
    const { unmount } = render(<ConnectionTab />);
    expect(screen.queryByText('Server source')).toBeNull();
    unmount();
    act(() => writePresence((s) => ({ ...s, sourceUrl: 'https://github.com/ChickadeeChat/chickadee-chat' })));
    render(<ConnectionTab />);
    expect(screen.getByText('Server source')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'github.com/ChickadeeChat/chickadee-chat' });
    expect(link.getAttribute('href')).toBe('https://github.com/ChickadeeChat/chickadee-chat');
  });

  it('runs the network check on Check and shows its answer', async () => {
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Direct connections should work on this network.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check' })).toBeTruthy();
  });
});

describe('ConnectionTab: where it lives', () => {
  it('shows the server and the backup count', () => {
    render(<ConnectionTab />);
    expect(screen.getByText('Custom · default.example')).toBeTruthy();
    expect(screen.getByText('1 backup server · set in Space Settings')).toBeTruthy();
  });

  it('shows a custom server', () => {
    writeSettings({ spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], customSignalingUrl: 'wss://own.example' }] });
    render(<ConnectionTab />);
    expect(screen.getByText('Custom · own.example')).toBeTruthy();
    expect(screen.getByText('No backup servers · set in Space Settings')).toBeTruthy();
  });

  it('shows a Space that names no server as No server', () => {
    writeSettings({ spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], ownerId: 'o' }] });
    render(<ConnectionTab />);
    expect(screen.getByText('No server')).toBeTruthy();
  });

  it('shows a hosted Space as This PC, with no way to move it from here', () => {
    writeSettings({ spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], hosted: true }] });
    render(<ConnectionTab />);
    expect(screen.getByText('This PC')).toBeTruthy();
    expect(screen.getByText('Lounge')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Host this Space here' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use the community server' })).toBeNull();
  });

  it('lists a backup offer as hosted only once the ledger grants this PC', () => {
    const own = 'F'.repeat(43);
    const me = 'm'.repeat(43);
    const offer = { id: 'space-2', name: 'Den', rooms: [], backupHost: true as const };
    writeSettings({ hostTls: { cert: 'C', key: 'K', fp: own }, userId: me, spaces: [offer] });
    const { unmount } = render(<ConnectionTab />);
    expect(screen.queryByText('Den (backup)')).toBeNull();
    unmount();
    const ledger = { gen: 0, rev: 1, hosts: [{ userId: 'o'.repeat(43), fp: 'A'.repeat(43) }, { userId: me, fp: own }], bans: [], switches: {}, sig: 'x' };
    writeSettings({ spaces: [{ ...offer, ledger }] });
    render(<ConnectionTab />);
    expect(screen.getByText('Den (backup)')).toBeTruthy();
  });
});

describe('ConnectionTab: hosting on this PC', () => {
  const openHost = (): void => {
    render(<ConnectionTab />);
  };

  it('saves a valid port', () => {
    openHost();
    const input = screen.getByPlaceholderText('Automatic');
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '30000' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(readSetting('hostPort')).toBe(30_000);
  });

  it('refuses an invalid port with a message and writes nothing', () => {
    writeSettings({ hostPort: 0 });
    openHost();
    const input = screen.getByPlaceholderText('Automatic');
    for (const bad of ['80', '70000', '8080x']) {
      act(() => input.focus());
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText('Enter a port from 1024 to 65535')).toBeTruthy();
      expect(readSetting('hostPort')).toBe(0);
    }
  });
});

describe('ConnectionTab: address friends use', () => {
  const field = (): HTMLInputElement => {
    render(<ConnectionTab />);
    return screen.getByPlaceholderText('myhome.example.com');
  };
  const type = (input: HTMLInputElement, value: string): void => {
    act(() => input.focus());
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };

  it('saves a valid name or address, and an empty one clears it', () => {
    writeSettings({ hostAddress: '' });
    const input = field();
    type(input, 'home.example.com');
    expect(readSetting('hostAddress')).toBe('home.example.com');
    type(input, '');
    expect(readSetting('hostAddress')).toBe('');
  });

  it('refuses junk with a message and writes nothing', () => {
    writeSettings({ hostAddress: '' });
    const input = field();
    type(input, 'https://home.example.com');
    expect(screen.getByText('Enter an address, e.g. myhome.example.com or wss://chat.example.com')).toBeTruthy();
    expect(readSetting('hostAddress')).toBe('');
  });

  it('says codes lead with it, unchecked, once hosting runs', async () => {
    writeSettings({ hostAddress: 'home.example.com' });
    bridge.status = { running: true, port: 28_080, urls: ['ws://home.example.com:28080', 'ws://192.168.2.5:28080'], error: null, reach: 'internet', ipv6: null };
    render(<ConnectionTab />);
    expect(await screen.findByText('Codes lead with home.example.com:28080 · not checked')).toBeTruthy();
  });
});

describe('ConnectionTab: reachability', () => {
  const hostRunning = async (reach: LocalSignalingStatus['reach'], urls: string[] = []): Promise<void> => {
    bridge.status = { running: true, port: 28_080, urls, error: null, reach, ipv6: null };
    render(<ConnectionTab />);
    await screen.findByText('Reachability');
  };

  it.each([
    ['internet', 'Reachable from the internet', '.ok-mark'],
    ['lan', 'LAN only', '.danger-mark'],
    ['off', 'LAN only', null],
    ['unmapped', 'Port mapping unavailable', '.danger-mark'],
    ['checking', 'Checking…', null],
  ] as const)('shows %s as %s', async (reach, text, mark) => {
    await hostRunning(reach);
    const glyph = screen.getByText(text).querySelector('svg');
    if (mark) expect(glyph?.matches(mark)).toBe(true);
    else expect(glyph).toBeNull();
  });

  it('explains a LAN-only host, an unmapped one and one with mapping off', async () => {
    await hostRunning('lan');
    expect(screen.getByText('Your router is behind another router or a shared address, so a forwarded port does not reach the internet.')).toBeTruthy();
    cleanup();
    await hostRunning('unmapped');
    expect(screen.getByText('Turn on UPnP in your router, or forward TCP port 28080 to this PC and enter your public address under Address friends use.')).toBeTruthy();
    cleanup();
    await hostRunning('off');
    expect(screen.getByText('Forward TCP port 28080 to this PC and enter your public address under Address friends use.')).toBeTruthy();
  });

  it('says codes lead with the entered address instead of the forwarding steps', async () => {
    writeSettings({ hostAddress: 'home.example.com' });
    await hostRunning('unmapped', ['ws://home.example.com:28080']);
    expect(screen.getByText('Codes lead with home.example.com:28080 · not checked')).toBeTruthy();
  });

  it('shows IPv6 only while the router holds a pinhole for it', async () => {
    await hostRunning('internet');
    expect(screen.queryByText('IPv6')).toBeNull();
    cleanup();
    bridge.status = { ...bridge.status, running: true, ipv6: 'open' };
    render(<ConnectionTab />);
    expect(await screen.findByText('IPv6')).toBeTruthy();
    expect(screen.getByText('Open')).toBeTruthy();
  });

  it('says invite codes carry the addresses in order', async () => {
    await hostRunning('internet', ['ws://203.0.113.7:28080']);
    expect(screen.getByText('Invite codes carry these, in this order · share the code')).toBeTruthy();
  });

  it('confirms reachability once a friend joined from outside', async () => {
    bridge.status = { running: true, port: 28_080, urls: [], error: null, reach: 'internet', ipv6: null, outsideJoin: true };
    render(<ConnectionTab />);
    expect(await screen.findByText('Confirmed · a friend joined from outside your network')).toBeTruthy();
  });

  it('shows no reachability while the server is not running, and the toggle writes its setting', async () => {
    bridge.status = { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null };
    render(<ConnectionTab />);
    await waitFor(() => expect(screen.queryByText('Reachability')).toBeNull());
    expect(readSetting('hostPortMapping')).toBe(true);
    fireEvent.click(screen.getByRole('switch', { name: 'Open a port on my router' }));
    expect(readSetting('hostPortMapping')).toBe(false);
  });
});
