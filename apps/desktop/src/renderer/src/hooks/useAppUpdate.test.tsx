// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { useAppUpdate } from './useAppUpdate';

type Listener = (...args: never[]) => void;

/** A bridge whose events the test fires, and whose `state()` answers with `found`. */
function stubBridge(found: Promise<UpdateSnapshot | null> = Promise.resolve(null)): Record<string, Listener> {
  const on: Record<string, Listener> = {};
  const subscription = (name: string) => (listener: Listener) => {
    on[name] = listener;
    return () => delete on[name];
  };
  window.chickadee = {
    update: {
      check: vi.fn(),
      download: vi.fn(() => Promise.resolve()),
      install: vi.fn(),
      state: vi.fn(() => found),
      onChecking: subscription('checking'),
      onAvailable: subscription('available'),
      onNotAvailable: subscription('notAvailable'),
      onError: subscription('error'),
      onDownloadProgress: subscription('progress'),
      onDownloaded: subscription('downloaded'),
    },
  } as unknown as typeof window.chickadee;
  return on;
}

const fire = (listener: Listener | undefined, ...args: unknown[]): void => act(() => (listener as (...a: unknown[]) => void)(...args));

async function mount() {
  const hook = renderHook(useAppUpdate);
  await act(async () => {});
  return hook;
}

describe('useAppUpdate', () => {
  it('returns a failed download to its card, where Download tries again', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.available, { version: '1.0.0', releaseNotes: null });
    act(() => result.current.download());

    fire(on.error, 'net::ERR_CONNECTION_RESET');

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.0', error: 'net::ERR_CONNECTION_RESET' });
    act(() => result.current.download());
    expect(result.current).toMatchObject({ status: 'downloading', percent: 0, error: null });
  });

  it('still reads a failed check as an error', async () => {
    const on = stubBridge();
    const { result } = await mount();

    fire(on.error, 'offline');

    expect(result.current).toMatchObject({ status: 'error', error: 'offline' });
  });

  it('picks up an update main found before this renderer loaded', async () => {
    stubBridge(Promise.resolve({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0\n- New' }));

    const { result } = await mount();

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0\n- New', percent: 100 });
  });

  it('keeps what an event said over an answer that arrives after it', async () => {
    let answer!: (found: UpdateSnapshot | null) => void;
    const on = stubBridge(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(useAppUpdate);

    fire(on.available, { version: '1.0.1', releaseNotes: null });
    await act(async () => answer({ status: 'available', version: '1.0.0', releaseNotes: null }));

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.1' });
  });

  it('keeps a dismissed update, so the title bar can bring its card back', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.available, { version: '1.0.0', releaseNotes: null });

    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ hidden: true, status: 'available', version: '1.0.0' });

    act(() => result.current.show());
    expect(result.current.hidden).toBe(false);
  });

  it('shows the card again when a check finds the update again', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.available, { version: '1.0.0', releaseNotes: null });
    act(() => result.current.dismiss());

    fire(on.available, { version: '1.0.0', releaseNotes: null });

    expect(result.current.hidden).toBe(false);
  });

  it('cannot hide a download in progress', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.available, { version: '1.0.0', releaseNotes: null });
    act(() => result.current.download());

    act(() => result.current.dismiss());

    expect(result.current.hidden).toBe(false);
  });
});
