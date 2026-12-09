// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({
  listSlots: vi.fn(),
  choose: vi.fn(),
  reset: vi.fn(),
  read: vi.fn(async () => null),
}));

let mod: typeof import('./customSfx');

beforeAll(async () => {
  window.chickadee = { customSfx: bridge } satisfies BridgeStub as unknown as typeof window.chickadee;
  mod = await import('./customSfx');
});

beforeEach(() => {
  vi.useFakeTimers();
  bridge.listSlots.mockResolvedValue(['join']);
});
afterEach(() => vi.useRealTimers());

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1);
};

describe('the custom SFX store', () => {
  it('lists the slots that have a sound at load, and follows a pick and a reset', async () => {
    mod.loadCustomSfx();
    await flush();
    expect(mod.readCustomSfx().slots).toEqual(['join']);

    bridge.choose.mockResolvedValue({ ok: true });
    mod.chooseCustomSfx('chat');
    expect(mod.readCustomSfx().busy).toBe('chat');
    await flush();
    expect(mod.readCustomSfx()).toMatchObject({ busy: null, slots: ['join', 'chat'] });

    bridge.reset.mockResolvedValue(undefined);
    mod.resetCustomSfx('join');
    await flush();
    expect(mod.readCustomSfx().slots).toEqual(['chat']);
  });

  it('shows a failed pick for three seconds', async () => {
    bridge.choose.mockResolvedValue({ error: 'not audio' });
    mod.chooseCustomSfx('leave');
    await flush();
    expect(mod.readCustomSfx().error).toBe('not audio');
    await vi.advanceTimersByTimeAsync(3000);
    expect(mod.readCustomSfx().error).toBeNull();
  });

  it('lists nothing when the load is cancelled before it lands', async () => {
    bridge.listSlots.mockResolvedValue(['deafen']);
    const cancel = mod.loadCustomSfx();
    cancel();
    await flush();
    expect(mod.readCustomSfx().slots).not.toContain('deafen');
  });
});
