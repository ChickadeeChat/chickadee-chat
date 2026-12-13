// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateSnapshot } from '../../../ipc/channels';

const snap = (patch: Partial<UpdateSnapshot> = {}): UpdateSnapshot => ({
  status: 'available',
  version: '1.0.0',
  releaseNotes: null,
  error: null,
  ...patch,
});

// The store subscribes at import, so each test stubs the bridge and then loads fresh modules.
let useAppUpdate: typeof import('./useAppUpdate').useAppUpdate;
let joinRoom: typeof import('../lib/currentRoom').joinRoom;
let leaveRoom: typeof import('../lib/currentRoom').leaveRoom;
let closeModal: typeof import('../lib/modals').closeModal;
let readOpenModal: typeof import('../lib/modals').readOpenModal;

/** A bridge whose pushes the test fires, and whose `state()` answers with `found`. */
async function stubBridge(found: Promise<UpdateSnapshot | null> = Promise.resolve(null)): Promise<{ push: (s: UpdateSnapshot) => void }> {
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
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  vi.resetModules();
  ({ joinRoom, leaveRoom } = await import('../lib/currentRoom'));
  ({ closeModal, readOpenModal } = await import('../lib/modals'));
  const { writeSettings } = await import('../lib/settings');
  writeSettings({ spaces: [{ id: 's', name: 'S', rooms: ['a', 'b'].map((id) => ({ id, label: id, icon: 'i' })) }], activeSpaceId: 's' });
  ({ useAppUpdate } = await import('./useAppUpdate'));
  return { push: (s) => act(() => listener!(s)) };
}

const download = (): ReturnType<typeof vi.fn> => window.chickadee!.update.download as unknown as ReturnType<typeof vi.fn>;

afterEach(cleanup);

const enter = (id = 'a'): void => void act(() => void joinRoom(id));
const leave = (): void => act(() => leaveRoom());

async function mount(inRoom = false) {
  if (inRoom) joinRoom('a');
  const hook = renderHook(() => useAppUpdate());
  await act(async () => {});
  return hook;
}

describe('useAppUpdate', () => {
  it('shows what main pushes', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);

    push(snap({ status: 'downloaded', releaseNotes: '## 1.0.0' }));

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0' });
  });

  it('asks for the download once an update is available, out of a room', async () => {
    const { push } = await stubBridge();
    await mount();

    push(snap());

    expect(download()).toHaveBeenCalledTimes(1);
  });

  it('waits while in a room and downloads on leaving', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);

    push(snap());
    expect(download()).not.toHaveBeenCalled();
    expect(result.current.status).toBe('available');

    leave();
    expect(download()).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed download until a push without the error', async () => {
    const { push } = await stubBridge();
    await mount();
    push(snap());
    push(snap({ error: 'net::ERR_CONNECTION_RESET' }));
    expect(download()).toHaveBeenCalledTimes(1);

    push(snap());
    expect(download()).toHaveBeenCalledTimes(2);
  });

  it('picks up an update main found before this renderer loaded', async () => {
    await stubBridge(Promise.resolve(snap({ status: 'downloaded', releaseNotes: '## 1.0.0\n- New' })));

    const { result } = await mount();

    expect(result.current).toMatchObject({ status: 'downloaded', version: '1.0.0', releaseNotes: '## 1.0.0\n- New' });
  });

  it('keeps what a push said over an answer that arrives after it', async () => {
    let answer!: (found: UpdateSnapshot | null) => void;
    const { push } = await stubBridge(new Promise((resolve) => (answer = resolve)));
    joinRoom('a');
    const { result } = renderHook(() => useAppUpdate());

    push(snap({ version: '1.0.1' }));
    await act(async () => answer(snap()));

    expect(result.current).toMatchObject({ status: 'available', version: '1.0.1' });
  });

  it('keeps a dismissed update, so the title bar can bring its card back', async () => {
    const { push } = await stubBridge();
    const { result } = await mount();
    push(snap({ status: 'downloaded' }));

    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ cardShown: false, status: 'downloaded', version: '1.0.0' });

    act(() => result.current.show());
    expect(result.current.cardShown).toBe(true);
  });

  it('shows the card again when a check finds the update again', async () => {
    const { push } = await stubBridge();
    const { result } = await mount();
    push(snap({ status: 'downloaded' }));
    act(() => result.current.dismiss());

    push(snap());
    push(snap({ status: 'downloaded' }));

    expect(result.current.cardShown).toBe(true);
  });

  it('holds the card during a call and shows it on leaving', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));
    expect(result.current.cardShown).toBe(false);

    leave();
    expect(result.current.cardShown).toBe(true);
  });

  it('shows a held card when asked, in a room', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));

    act(() => result.current.show());

    expect(result.current.cardShown).toBe(true);
  });

  it('holds the card again in the next call after one where it was asked for', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));
    act(() => result.current.show());

    leave();
    expect(result.current.cardShown).toBe(true);

    enter();
    expect(result.current.cardShown).toBe(false);
  });

  it('holds the card again in the next room, switched to with no leave between', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));
    act(() => result.current.show());
    expect(result.current.cardShown).toBe(true);

    enter('b');
    expect(result.current.cardShown).toBe(false);
  });

  it.each(['available', 'downloading'] as const)('shows no card while %s', async (status) => {
    const { push } = await stubBridge();
    const { result } = await mount();

    push(snap({ status }));

    expect(result.current).toMatchObject({ ready: false, cardShown: false, arrowShown: false });
  });

  it('shows the arrow exactly when a ready update has no card', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));
    expect(result.current).toMatchObject({ arrowShown: true, cardShown: false });

    act(() => result.current.show());
    expect(result.current).toMatchObject({ arrowShown: false, cardShown: true });

    leave();
    expect(result.current).toMatchObject({ arrowShown: false, cardShown: true });

    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ arrowShown: true, cardShown: false });
  });

  it('installs a downloaded update, else opens About and checks', async () => {
    const { push } = await stubBridge();
    const { result } = await mount();
    const { check, install } = window.chickadee!.update;

    act(() => result.current.update());
    expect(readOpenModal()).toEqual({ kind: 'about', tab: 'about' });
    expect(check).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    closeModal();

    push(snap({ status: 'downloaded' }));
    act(() => result.current.update());
    expect(install).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toBeNull();
  });

  it('keeps a dismissed card hidden after leaving', async () => {
    const { push } = await stubBridge();
    const { result } = await mount(true);
    push(snap({ status: 'downloaded' }));
    act(() => result.current.show());
    act(() => result.current.dismiss());

    leave();

    expect(result.current.cardShown).toBe(false);
  });
});
