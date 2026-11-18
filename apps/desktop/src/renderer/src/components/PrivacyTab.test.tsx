// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const R2 = 'pub-1.r2.dev';

// The tab reads the build's config once, at import, as the app does.
async function renderWith(config: Partial<typeof window.chickadee>): Promise<string> {
  window.chickadee = config as typeof window.chickadee;
  vi.resetModules();
  const { PrivacyTab } = await import('./PrivacyTab');
  render(<PrivacyTab />);
  return document.body.textContent ?? '';
}

afterEach(() => cleanup());

describe('PrivacyTab', () => {
  it('names every host the official build reaches, R2 by its provider', async () => {
    const text = await renderWith({
      signalingUrl: 'wss://signal.example.com',
      iceServers: [{ urls: 'stun:stun.example.com:3478' }, { urls: 'turn:relay.example.com:3478' }],
      updateHost: R2,
      voicePackHost: R2,
      reportHost: 'reports.example.com',
    });
    expect(text).toContain("A Space runs on its host's PC, on ours (signal.example.com), or on a server its members set.");
    expect(text).toContain('stun.example.com see your IP address');
    expect(text).not.toContain('relay.example.com');
    expect(text).toContain(`Cloudflare R2 (${R2}) serves updates and the voice pack, so it sees your IP address`);
    expect(screen.getByRole('heading', { name: 'Problem reports' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Report a problem' })).toBeDefined();
  });

  it('says what a Space hosted on this PC exposes', async () => {
    const text = await renderWith({});
    expect(text).toContain('A Space you host');
    expect(text).toContain('Friends connect straight to your PC over an encrypted connection');
    expect(text).toContain('Backup hosts');
  });

  it('names two feed hosts together, and only what each build serves', async () => {
    expect(await renderWith({ updateHost: 'updates.example.com', voicePackHost: 'voices.example.com' })).toContain(
      'updates.example.com and voices.example.com serve updates and the voice pack, so they see',
    );
    cleanup();
    expect(await renderWith({ voicePackHost: 'voices.example.com' })).toContain('voices.example.com serves the voice pack, so it sees your IP address when Chickadee downloads the voice pack.');
  });

  it('leaves out what a build without defaults never reaches', async () => {
    const text = await renderWith({ signalingUrl: '', iceServers: [] });
    expect(text).toContain("A Space runs on its host's PC or on a server its members set.");
    expect(text).not.toContain('STUN servers');
    expect(text).not.toContain('Updates and voices');
    expect(text).toContain('They stay on this PC.');
    expect(screen.queryByRole('heading', { name: 'Problem reports' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });
});
