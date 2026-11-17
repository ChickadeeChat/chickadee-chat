// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readOpenModal, resetModals } from '../../lib/modals';
import { resetNatCheck } from '../../lib/natCheck';
import { resetPresence, writePresence } from '../../lib/presence';
import { readSetting, writeSettings } from '../../lib/settings';
import type { LocalSignalingStatus } from '../../../../ipc/channels';
import { ConnectionTab } from './ConnectionTab';

// hasDefault is read when the tab module loads, so a build default is stubbed before it.
const bridge = vi.hoisted(() => {
  const state = { status: { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null } as LocalSignalingStatus };
  window.chickadee = {
    signalingUrl: 'wss://default.example',
    localSignaling: { status: async () => state.status, onStatus: () => () => {} },
  } as unknown as typeof window.chickadee;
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
      { id: 'space-1', name: 'Lounge', rooms: [], fallbackSignalingUrls: ['wss://b.example'] },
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

  it('shows the server source link only when the server sent one', () => {
    const { unmount } = render(<ConnectionTab />);
    expect(screen.queryByText('Server source')).toBeNull();
    unmount();
    act(() => writePresence((s) => ({ ...s, sourceUrl: 'https://github.com/AshesX/chickadee-chat' })));
    render(<ConnectionTab />);
    expect(screen.getByText('Server source')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'github.com/AshesX/chickadee-chat' });
    expect(link.getAttribute('href')).toBe('https://github.com/AshesX/chickadee-chat');
  });

  it("saves the override to the active Space's record only", () => {
    render(<ConnectionTab />);
    const input = document.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '  ws://192.168.1.50:8080 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const spaces = readSetting('spaces');
    expect(spaces[0].customSignalingUrl).toBe('ws://192.168.1.50:8080');
    expect(spaces[1].customSignalingUrl).toBeUndefined();
  });

  it('runs the network check on Check and shows its answer', async () => {
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Direct connections should work on this network.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check' })).toBeTruthy();
  });
});

describe('ConnectionTab: hosting on this PC', () => {
  const openHost = (): void => {
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
  };
  const hostedIds = (): string[] => readSetting('spaces').filter((s) => s.hosted).map((s) => s.id);

  it('hosts the active Space here and clears its pin', () => {
    writeSettings({ spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], customSignalingUrl: 'wss://own.example' }] });
    openHost();
    expect(screen.getByText('None')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Host this Space here' }));
    expect(hostedIds()).toEqual(['space-1']);
    expect(readSetting('spaces')[0]).not.toHaveProperty('customSignalingUrl');
    expect(screen.getByText('Members follow once they paste a fresh code.')).toBeTruthy();
  });

  it('offers the community server only for a hosted Space, and that unmarks it', () => {
    openHost();
    expect(screen.queryByRole('button', { name: 'Use the community server' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Host this Space here' }));
    expect(screen.getByText('Lounge')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use the community server' }));
    expect(hostedIds()).toEqual([]);
    expect(readSetting('spaces')[0].customSignalingUrl).toBe('');
    expect(screen.getByText('Members follow once they pick Community too.')).toBeTruthy();
  });

  it('unmarks a hosted Space when a server is typed as the override', () => {
    writeSettings({ spaces: [{ id: 'space-1', name: 'Lounge', rooms: [], hosted: true }] });
    render(<ConnectionTab />);
    const input = document.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: 'ws://192.168.1.50:8080' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(hostedIds()).toEqual([]);
    expect(readSetting('spaces')[0].customSignalingUrl).toBe('ws://192.168.1.50:8080');
  });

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
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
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
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
    expect(await screen.findByText('Codes lead with home.example.com:28080 · not checked')).toBeTruthy();
  });
});

describe('ConnectionTab: reachability', () => {
  const hostRunning = async (reach: LocalSignalingStatus['reach'], urls: string[] = []): Promise<void> => {
    bridge.status = { running: true, port: 28_080, urls, error: null, reach, ipv6: null };
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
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

  it('explains a LAN-only and an unmapped host', async () => {
    await hostRunning('lan');
    expect(screen.getByText('Your router is behind another router or a shared address, so a forwarded port does not reach the internet.')).toBeTruthy();
    cleanup();
    await hostRunning('unmapped');
    expect(screen.getByText('Forward TCP port 28080 to this PC in your router, or turn on UPnP there.')).toBeTruthy();
  });

  it('shows IPv6 only while the router holds a pinhole for it', async () => {
    await hostRunning('internet');
    expect(screen.queryByText('IPv6')).toBeNull();
    cleanup();
    bridge.status = { ...bridge.status, running: true, ipv6: 'open' };
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
    expect(await screen.findByText('IPv6')).toBeTruthy();
    expect(screen.getByText('Open')).toBeTruthy();
  });

  it('says invite codes carry the addresses in order', async () => {
    await hostRunning('internet', ['ws://203.0.113.7:28080']);
    expect(screen.getByText('Invite codes carry these, in this order · share the code')).toBeTruthy();
  });

  it('shows no reachability while the server is not running, and the toggle writes its setting', async () => {
    bridge.status = { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null };
    render(<ConnectionTab />);
    fireEvent.click(screen.getByRole('tab', { name: 'Hosting on this PC' }));
    await waitFor(() => expect(screen.queryByText('Reachability')).toBeNull());
    expect(readSetting('hostPortMapping')).toBe(true);
    fireEvent.click(screen.getByRole('switch'));
    expect(readSetting('hostPortMapping')).toBe(false);
  });
});
