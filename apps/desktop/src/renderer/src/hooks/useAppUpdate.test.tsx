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
      onDownloaded: subscription('downloaded'),
    },
  } as unknown as typeof window.chickadee;
  return on;
}

const fire = (listener: Listener | undefined, ...args: unknown[]): void => act(() => (listener as (...a: unknown[]) => void)(...args));

const download = (): ReturnType<typeof vi.fn> => window.chickadee!.update.download as unknown as ReturnType<typeof vi.fn>;

async function mount(inRoom = false) {
  const hook = renderHook(({ inRoom }) => useAppUpdate(inRoom), { initialProps: { inRoom } });
  await act(async () => {});
  return hook;
}

describe('useAppUpdate', () => {
  it('downloads once an update is found, out of a room', async () => {
    const on = stubBridge();
    const { result } = await mount();

    fire(on.available, { version: '1.0.0', releaseNotes: null });

    expect(download()).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ status: 'downloading', version: '1.0.0' });
  });

  it('waits while in a room and downloads on leaving', async () => {
    const on = stubBridge();
    const { result, rerender } = await mount(true);

    fire(on.available, { version: '1.0.0', releaseNotes: null });
    expect(download()).not.toHaveBeenCalled();
    expect(result.current.status).toBe('available');

    rerender({ inRoom: false });
    expect(download()).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('downloading');
  });

  it('does not retry a failed download at once, only when a check finds the update again', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.available, { version: '1.0.0', releaseNotes: null });

    fire(on.error, 'net::ERR_CONNECTION_RESET');

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.0', error: 'net::ERR_CONNECTION_RESET' });
    expect(download()).toHaveBeenCalledTimes(1);

    fire(on.available, { version: '1.0.0', releaseNotes: null });
    expect(download()).toHaveBeenCalledTimes(2);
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

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0\n- New' });
  });

  it('keeps what an event said over an answer that arrives after it', async () => {
    let answer!: (found: UpdateSnapshot | null) => void;
    const on = stubBridge(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(({ inRoom }) => useAppUpdate(inRoom), { initialProps: { inRoom: true } });

    fire(on.available, { version: '1.0.1', releaseNotes: null });
    await act(async () => answer({ status: 'available', version: '1.0.0', releaseNotes: null }));

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.1' });
  });

  it('keeps a dismissed update, so the title bar can bring its card back', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.downloaded, { version: '1.0.0' });

    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ hidden: true, status: 'downloaded', version: '1.0.0' });

    act(() => result.current.show());
    expect(result.current.hidden).toBe(false);
  });

  it('shows the card again when a check finds the update again', async () => {
    const on = stubBridge();
    const { result } = await mount();
    fire(on.downloaded, { version: '1.0.0' });
    act(() => result.current.dismiss());

    fire(on.available, { version: '1.0.0', releaseNotes: null });

    expect(result.current.hidden).toBe(false);
  });
});
