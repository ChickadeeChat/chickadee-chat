// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let lists: typeof import('./personLists');
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  lists = await import('./personLists');
  ({ readSetting, writeSetting } = await import('./settings'));
});

beforeEach(() => {
  writeSetting('autoAcceptUsers', []);
  writeSetting('trustedFolderViewers', []);
});

describe.each([
  ['trustedSenders', 'autoAcceptUsers'],
  ['trustedViewers', 'trustedFolderViewers'],
] as const)('%s', (name, key) => {
  const list = () => lists[name];

  it('has someone once added', () => {
    expect(list().has('u1')).toBe(false);
    list().add('u1', 'Ada');
    expect(list().has('u1')).toBe(true);
    expect(readSetting(key)).toEqual([{ userId: 'u1', displayName: 'Ada' }]);
  });

  it('keeps one entry when someone already listed is added again', () => {
    list().add('u1', 'Ada');
    list().add('u1', 'Ada again');
    expect(readSetting(key)).toEqual([{ userId: 'u1', displayName: 'Ada' }]);
  });

  it('removes', () => {
    list().add('u1', 'Ada');
    list().add('u2', 'Bo');
    list().remove('u1');
    expect(readSetting(key)).toEqual([{ userId: 'u2', displayName: 'Bo' }]);
  });

  it('toggles in, then out', () => {
    list().toggle('u1', 'Ada');
    expect(list().has('u1')).toBe(true);
    list().toggle('u1', 'Ada');
    expect(list().has('u1')).toBe(false);
  });
});
