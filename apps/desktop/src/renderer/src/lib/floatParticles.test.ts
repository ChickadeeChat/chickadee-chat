// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let store: typeof import('./floatParticles');
let roomChanged: () => void;
let visibility: (visible: boolean) => void;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.doMock('./currentRoom', () => ({
    subscribeCurrentRoom: (l: () => void) => {
      roomChanged = l;
      return () => {};
    },
  }));
  window.chickadee = {
    onWindowVisibilityChange: (l: (visible: boolean) => void) => {
      visibility = l;
      return () => {};
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  (globalThis.CSS as unknown) ??= {};
  globalThis.CSS.escape ??= (s: string) => s;
  store = await import('./floatParticles');
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('./currentRoom');
});

describe('float particles', () => {
  it('adds a particle and tells subscribers', () => {
    const listener = vi.fn();
    store.subscribeFloats(listener);
    store.spawn('🎉', 'self', 'reaction');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.readFloats()).toHaveLength(1);
    expect(store.readFloats()[0]).toMatchObject({ glyph: '🎉', kind: 'reaction' });
  });

  it('expires after its duration', () => {
    store.spawn('🎉', 'self', 'reaction');
    vi.advanceTimersByTime(3600);
    expect(store.readFloats()).toHaveLength(0);
  });

  it('drops the oldest past the budget', () => {
    for (let i = 0; i < 31; i++) store.spawn(String(i), 'self', 'note');
    const floats = store.readFloats();
    expect(floats).toHaveLength(30);
    expect(floats[0]!.glyph).toBe('1');
  });

  it('clears on a room change and cancels pending removals', () => {
    store.spawn('🎉', 'self', 'reaction');
    roomChanged();
    expect(store.readFloats()).toHaveLength(0);
    const listener = vi.fn();
    store.subscribeFloats(listener);
    vi.advanceTimersByTime(5000);
    expect(listener).not.toHaveBeenCalled();
  });

  it('spawns nothing while the window is hidden', () => {
    visibility(false);
    store.spawn('🎉', 'self', 'reaction');
    expect(store.readFloats()).toHaveLength(0);
    visibility(true);
    store.spawn('🎉', 'self', 'reaction');
    expect(store.readFloats()).toHaveLength(1);
  });
});
