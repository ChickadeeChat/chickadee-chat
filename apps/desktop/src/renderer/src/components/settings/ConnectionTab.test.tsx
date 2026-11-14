// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resetNatCheck } from '../../lib/natCheck';
import { resetPresence, writePresence } from '../../lib/presence';
import { readSetting, writeSettings } from '../../lib/settings';
import { ConnectionTab } from './ConnectionTab';

// hasDefault is read when the tab module loads, so a build default is stubbed before it.
vi.hoisted(() => {
  window.chickadee = { signalingUrl: 'wss://default.example' } as unknown as typeof window.chickadee;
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
  });

  it('offers a public server only for a hosted Space, and that unmarks it', () => {
    openHost();
    expect(screen.queryByRole('button', { name: 'Use a public community server' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Host this Space here' }));
    expect(screen.getByText('Lounge')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use a public community server' }));
    expect(hostedIds()).toEqual([]);
    expect(readSetting('spaces')[0].customSignalingUrl).toBe('');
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
