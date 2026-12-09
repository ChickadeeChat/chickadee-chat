// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDeafened, writeDeafened } from '../lib/deafen';
import { resetMuted, writeMuted } from '../lib/mute';
import { useTraySync } from './useTraySync';

const setTrayState = vi.fn();

beforeEach(() => {
  setTrayState.mockClear();
  window.chickadee = { setTrayState } satisfies BridgeStub as unknown as typeof window.chickadee;
});

afterEach(() => {
  cleanup();
  resetMuted();
  resetDeafened();
  delete (window as { chickadee?: unknown }).chickadee;
});

describe('useTraySync', () => {
  it('pushes the label with the composite mute, again on each change', () => {
    const { rerender } = renderHook(({ label }) => useTraySync(label), { initialProps: { label: 'a' as string | null } });
    expect(setTrayState).toHaveBeenLastCalledWith({ room: 'a', muted: false, deafened: false });

    act(() => writeMuted(true));
    expect(setTrayState).toHaveBeenLastCalledWith({ room: 'a', muted: true, deafened: false });

    act(() => writeMuted(false));
    act(() => writeDeafened(true));
    expect(setTrayState).toHaveBeenLastCalledWith({ room: 'a', muted: true, deafened: true });

    rerender({ label: null });
    expect(setTrayState).toHaveBeenLastCalledWith({ room: null, muted: true, deafened: true });
  });
});
