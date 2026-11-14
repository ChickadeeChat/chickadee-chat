// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSignalingStatus } from '../../../ipc/channels';

const IDLE: LocalSignalingStatus = { running: false, port: null, urls: [], error: null };
const running = (port: number): LocalSignalingStatus => ({ running: true, port, urls: [`ws://192.168.1.5:${port}`], error: null });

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

  it('resolves to the stored status without a bridge', async () => {
    window.chickadee = { ...window.chickadee, localSignaling: undefined } as unknown as typeof window.chickadee;
    push(running(28_081));
    await expect(localHost.refreshLocalHost()).resolves.toEqual(running(28_081));
  });
});
