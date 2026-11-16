// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSignalingStatus } from '../../../ipc/channels';

const IDLE: LocalSignalingStatus = { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null };
const running = (port: number): LocalSignalingStatus => ({ running: true, port, urls: [`ws://192.168.1.5:${port}`], error: null, reach: 'off', ipv6: null });

let push: (status: LocalSignalingStatus) => void;
let localHost: typeof import('./localHost');
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;

// The store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test' },
    saveSettings: vi.fn(),
    localSignaling: { status: async () => IDLE, onStatus: (listener: typeof push) => void (push = listener) },
  } as unknown as typeof window.chickadee;
  localHost = await import('./localHost');
  ({ readSetting, writeSetting } = await import('./settings'));
});

beforeEach(() => writeSetting('hostPort', 0));

describe('localHost', () => {
  it('saves the port of a first start while none is chosen', () => {
    push(running(28_081));
    expect(readSetting('hostPort')).toBe(28_081);
    expect(localHost.readLocalHost().urls).toEqual(['ws://192.168.1.5:28081']);
  });

  it('never overwrites a saved port', () => {
    writeSetting('hostPort', 30_000);
    push(running(28_081));
    expect(readSetting('hostPort')).toBe(30_000);
  });

  it('saves nothing for a status that is not running', () => {
    push({ ...IDLE, error: 'x' });
    expect(readSetting('hostPort')).toBe(0);
  });

  it('refresh applies the bridge answer and returns the stored status', async () => {
    push(running(28_081));
    await expect(localHost.refreshLocalHost()).resolves.toEqual(IDLE);
    expect(localHost.readLocalHost()).toEqual(IDLE);
  });

  describe('lostConnectionText', () => {
    const DEFAULT = 'wss://signal.example.com';
    const BACKUP = 'wss://backup.example.com';

    it('tells a host its own server is not running', () => {
      expect(localHost.lostConnectionText(['ws://127.0.0.1:28081'], 'ws://127.0.0.1:28081', DEFAULT)).toBe(localHost.HOSTING_DOWN);
    });

    it("tells a member of a Space pinned elsewhere that the host is gone", () => {
      expect(localHost.lostConnectionText(['wss://friend.example.com'], 'wss://friend.example.com', DEFAULT)).toBe("Can't reach this Space's host. Retrying…");
    });

    it('keeps the signaling-server wording on the build default', () => {
      expect(localHost.lostConnectionText([DEFAULT], DEFAULT, DEFAULT)).toBe('Lost connection to the signaling server. Retrying…');
      expect(localHost.lostConnectionText([DEFAULT, BACKUP], BACKUP, DEFAULT)).toBe('No signaling server reachable. Retrying backup.example.com…');
    });

    it('says the owner changed, wherever it was trying, when the last server named one the record cannot follow', () => {
      for (const endpoints of [[DEFAULT], ['wss://friend.example.com'], ['ws://127.0.0.1:28081']]) {
        expect(localHost.lostConnectionText(endpoints, endpoints[0]!, DEFAULT, true)).toBe("Owner changed while you were away · Paste the Space's code again");
      }
    });

    it("keeps the signaling-server wording on a dev build's loopback default", () => {
      const dev = 'ws://localhost:8080';
      expect(localHost.lostConnectionText([dev], dev, dev)).toBe('Lost connection to the signaling server. Retrying…');
    });

    it('reads a build with no default as pinned', () => {
      expect(localHost.lostConnectionText(['wss://friend.example.com'], 'wss://friend.example.com', '')).toBe("Can't reach this Space's host. Retrying…");
    });
  });

  it('resolves to the stored status without a bridge', async () => {
    window.chickadee = { ...window.chickadee, localSignaling: undefined } as unknown as typeof window.chickadee;
    push(running(28_081));
    await expect(localHost.refreshLocalHost()).resolves.toEqual(running(28_081));
  });

  describe('offerLaunchOnStartup', () => {
    let toasts: typeof import('./toasts');
    beforeAll(async () => {
      toasts = await import('./toasts');
    });
    beforeEach(() => {
      toasts.resetToasts();
      writeSetting('launchOnStartup', false);
      writeSetting('startMinimized', false);
    });

    it('offers a toast while launch on startup is off', () => {
      localHost.offerLaunchOnStartup();
      expect(toasts.readToasts().map((t) => t.text)).toEqual(['Friends can join while Chickadee runs']);
    });

    it('offers nothing once launch on startup is on', () => {
      writeSetting('launchOnStartup', true);
      localHost.offerLaunchOnStartup();
      expect(toasts.readToasts()).toEqual([]);
    });

    it('its button turns on launch on startup and start minimized', () => {
      localHost.offerLaunchOnStartup();
      toasts.readToasts()[0].action!.run();
      expect(readSetting('launchOnStartup')).toBe(true);
      expect(readSetting('startMinimized')).toBe(true);
    });
  });

  describe('onlyLan', () => {
    const live = (over: Partial<LocalSignalingStatus>): LocalSignalingStatus => ({ ...running(28_080), reach: 'unmapped', ...over });

    it.each([
      ['unmapped', true],
      ['lan', true],
      ['off', true],
      ['internet', false],
      ['checking', false],
    ] as const)('reach %s is %s', (reach, expected) => {
      expect(localHost.onlyLan(live({ reach }), '')).toBe(expected);
    });

    it('is false with an open IPv6 address, a typed host address, or nothing running', () => {
      expect(localHost.onlyLan(live({ ipv6: 'open' }), '')).toBe(false);
      expect(localHost.onlyLan(live({}), ' example.com ')).toBe(false);
      expect(localHost.onlyLan({ ...IDLE, reach: 'unmapped' }, '')).toBe(false);
    });
  });
});
