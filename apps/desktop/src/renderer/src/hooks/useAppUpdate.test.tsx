// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { useAppUpdate } from './useAppUpdate';

const snap = (patch: Partial<UpdateSnapshot> = {}): UpdateSnapshot => ({
  status: 'available',
  version: '1.0.0',
  releaseNotes: null,
  error: null,
  ...patch,
});

/** A bridge whose pushes the test fires, and whose `state()` answers with `found`. */
function stubBridge(found: Promise<UpdateSnapshot | null> = Promise.resolve(null)): { push: (s: UpdateSnapshot) => void } {
  let listener: ((s: UpdateSnapshot) => void) | undefined;
  window.chickadee = {
    update: {
      check: vi.fn(),
      download: vi.fn(() => Promise.resolve()),
      install: vi.fn(),
      state: vi.fn(() => found),
      onChanged: (l: (s: UpdateSnapshot) => void) => {
        listener = l;
        return () => (listener = undefined);
      },
    },
  } as unknown as typeof window.chickadee;
  return { push: (s) => act(() => listener!(s)) };
}

const download = (): ReturnType<typeof vi.fn> => window.chickadee!.update.download as unknown as ReturnType<typeof vi.fn>;

async function mount(inRoom = false) {
  const hook = renderHook(({ inRoom }) => useAppUpdate(inRoom), { initialProps: { inRoom } });
  await act(async () => {});
  return hook;
}

describe('useAppUpdate', () => {
  it('shows what main pushes', async () => {
    const { push } = stubBridge();
    const { result } = await mount(true);

    push(snap({ status: 'downloaded', releaseNotes: '## 1.0.0' }));

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0' });
  });

  it('asks for the download once an update is available, out of a room', async () => {
    const { push } = stubBridge();
    await mount();

    push(snap());

    expect(download()).toHaveBeenCalledTimes(1);
  });

  it('waits while in a room and downloads on leaving', async () => {
    const { push } = stubBridge();
    const { result, rerender } = await mount(true);

    push(snap());
    expect(download()).not.toHaveBeenCalled();
    expect(result.current.status).toBe('available');

    rerender({ inRoom: false });
    expect(download()).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed download until a push without the error', async () => {
    const { push } = stubBridge();
    await mount();
    push(snap());
    push(snap({ error: 'net::ERR_CONNECTION_RESET' }));
    expect(download()).toHaveBeenCalledTimes(1);

    push(snap());
    expect(download()).toHaveBeenCalledTimes(2);
  });

  it('picks up an update main found before this renderer loaded', async () => {
    stubBridge(Promise.resolve(snap({ status: 'downloaded', releaseNotes: '## 1.0.0\n- New' })));

    const { result } = await mount();

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0\n- New' });
  });

  it('keeps what a push said over an answer that arrives after it', async () => {
    let answer!: (found: UpdateSnapshot | null) => void;
    const { push } = stubBridge(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(({ inRoom }) => useAppUpdate(inRoom), { initialProps: { inRoom: true } });

    push(snap({ version: '1.0.1' }));
    await act(async () => answer(snap()));

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.1' });
  });

  it('keeps a dismissed update, so the title bar can bring its card back', async () => {
    const { push } = stubBridge();
    const { result } = await mount();
    push(snap({ status: 'downloaded' }));

    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ cardShown: false, status: 'downloaded', version: '1.0.0' });

    act(() => result.current.show());
    expect(result.current.cardShown).toBe(true);
  });

  it('shows the card again when a check finds the update again', async () => {
    const { push } = stubBridge();
    const { result } = await mount();
    push(snap({ status: 'downloaded' }));
    act(() => result.current.dismiss());

    push(snap());
    push(snap({ status: 'downloaded' }));

    expect(result.current.cardShown).toBe(true);
  });

  it('holds the card during a call and shows it on leaving', async () => {
    const { push } = stubBridge();
    const { result, rerender } = await mount(true);
    push(snap({ status: 'downloaded' }));
    expect(result.current.cardShown).toBe(false);

    rerender({ inRoom: false });
    expect(result.current.cardShown).toBe(true);
  });

  it('shows a held card when asked, in a room', async () => {
    const { push } = stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));

    act(() => result.current.show());

    expect(result.current.cardShown).toBe(true);
  });

  it('holds the card again in the next call after one where it was asked for', async () => {
    const { push } = stubBridge();
    const { result, rerender } = await mount(true);
    push(snap({ status: 'downloaded' }));
    act(() => result.current.show());

    rerender({ inRoom: false });
    expect(result.current.cardShown).toBe(true);

    rerender({ inRoom: true });
    expect(result.current.cardShown).toBe(false);
  });

  it('keeps a dismissed card hidden after leaving', async () => {
    const { push } = stubBridge();
    const { result, rerender } = await mount(true);
    push(snap({ status: 'downloaded' }));
    act(() => result.current.show());
    act(() => result.current.dismiss());

    rerender({ inRoom: false });

    expect(result.current.cardShown).toBe(false);
  });
});
