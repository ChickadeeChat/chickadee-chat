// @vitest-environment jsdom
import { Presentation } from 'lucide-react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import type { Peer } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { readToasts, resetToasts } from '../lib/toasts';
import { useStageSpotlight, type StageSpotlightArgs } from './useStageSpotlight';
import type { MessageListener, SignalingState } from './useSignaling';

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

const peers = [
  { id: 'peer-b', displayName: 'Bob' },
  { id: 'peer-c', displayName: 'Cara' },
] as unknown as Peer[];

afterEach(cleanup);

beforeEach(() => {
  capture.reset();
  resetToasts();
  resetPresence();
  writePresence((s) => ({ ...s, peers }));
});

/** Stage fields that arrive as presence rather than as the hook's arguments. */
const PRESENCE = new Set(['status', 'selfId', 'spotlightHolderId']);
const CAPTURE = new Set(['sharingScreen', 'cameraEnabled']);
type Patch = Partial<StageSpotlightArgs> &
  Partial<Pick<SignalingState, 'status' | 'selfId' | 'spotlightHolderId'>> & { sharingScreen?: boolean; cameraEnabled?: boolean };
const pick = (patch: Patch, presence: boolean) =>
  Object.fromEntries(Object.entries(patch).filter(([key]) => !CAPTURE.has(key) && PRESENCE.has(key) === presence));
/** The capture fields a patch carries, as the module holds them. */
const captureOf = ({ sharingScreen, cameraEnabled }: Patch) => ({
  ...(sharingScreen !== undefined && { screen: sharingScreen ? ({} as MediaStream) : null }),
  ...(cameraEnabled !== undefined && { camera: cameraEnabled ? ({} as MediaStream) : null }),
});

function setup(initial: Patch = {}) {
  writePresence((s) => ({ ...s, status: 'connected', selfId: 'self', spotlightHolderId: null, ...pick(initial, true) }));
  let listener: MessageListener | null = null;
  const fns = {
    claimSpotlight: vi.fn(),
    releaseSpotlight: vi.fn(),
    stopScreenShare: capture.stopScreenShare,
    subscribe: vi.fn((l: MessageListener) => {
      listener = l;
      return () => {};
    }),
  };
  capture.set(captureOf(initial));
  let props: StageSpotlightArgs = {
    currentRoomId: 'room-1',
    claimSpotlight: fns.claimSpotlight,
    releaseSpotlight: fns.releaseSpotlight,
    subscribe: fns.subscribe,
    ...(pick(initial, false) as Partial<StageSpotlightArgs>),
  };
  const hook = renderHook((p: StageSpotlightArgs) => useStageSpotlight(p), { initialProps: props });
  const update = (patch: Patch) =>
    act(() => {
      writePresence((s) => ({ ...s, ...pick(patch, true) }));
      capture.set(captureOf(patch));
      props = { ...props, ...(pick(patch, false) as Partial<StageSpotlightArgs>) };
      hook.rerender(props);
    });
  const busy = (holderId: string) => act(() => listener?.({ type: 'spotlight-busy', holderId }));
  return { ...fns, result: hook.result, update, busy };
}

describe('useStageSpotlight', () => {
  it('claims the stage when a share starts and releases it when the share stops', () => {
    const s = setup();
    s.update({ sharingScreen: true });
    expect(s.claimSpotlight).toHaveBeenCalledWith('screen');
    s.update({ spotlightHolderId: 'self' });
    s.update({ sharingScreen: false });
    expect(s.releaseSpotlight).toHaveBeenCalledTimes(1);
  });

  it('stops a taken-over screen share and names who took the stage', () => {
    const s = setup();
    s.update({ sharingScreen: true });
    s.update({ spotlightHolderId: 'self' });
    s.update({ spotlightHolderId: 'peer-b' });
    expect(s.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(readToasts()).toEqual([{ text: 'Bob took over the stage', info: true, icon: Presentation }]);
  });

  it('keeps a taken-over camera running', () => {
    const s = setup({ cameraEnabled: true });
    act(() => s.result.current.spotlightCamera());
    s.update({ spotlightHolderId: 'self' });
    s.update({ spotlightHolderId: 'peer-b' });
    expect(readToasts()).toEqual([{ text: 'Bob took over the stage', info: true, icon: Presentation }]);
    expect(s.stopScreenShare).not.toHaveBeenCalled();
  });

  it('does not stop a share the user already ended as the take-over landed', () => {
    const s = setup();
    s.update({ sharingScreen: true });
    s.update({ spotlightHolderId: 'self' });
    s.update({ sharingScreen: false });
    s.update({ spotlightHolderId: 'peer-b' });
    expect(s.stopScreenShare).not.toHaveBeenCalled();
  });

  it('reports nothing when the stage is released or was never ours', () => {
    const s = setup({ spotlightHolderId: 'self' });
    s.update({ spotlightHolderId: null });
    s.update({ spotlightHolderId: 'peer-b' });
    expect(readToasts()).toEqual([]);
  });

  it('treats the next room holder as no take-over after a room switch', () => {
    const s = setup({ sharingScreen: true });
    s.update({ spotlightHolderId: 'self' });
    s.update({ currentRoomId: 'room-2' });
    s.update({ spotlightHolderId: 'peer-c' });
    expect(readToasts()).toEqual([]);
    expect(s.stopScreenShare).not.toHaveBeenCalled();
  });

  it('keeps the intent of a share started under someone else, so a free stage is re-claimed', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.claimSpotlight.mockClear();
    s.update({ currentRoomId: 'room-2', spotlightHolderId: null });
    expect(s.claimSpotlight).toHaveBeenCalledWith('screen');
  });

  it('offers a take-over when the claim is busy, and confirming forces it', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.busy('peer-b');
    expect(s.result.current.pendingTakeover).toEqual({ kind: 'screen', holderName: 'Bob' });
    act(() => s.result.current.confirmTakeover());
    expect(s.claimSpotlight).toHaveBeenLastCalledWith('screen', true);
    expect(s.result.current.pendingTakeover).toBeNull();
  });

  it('declining a screen take-over stops the share', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.busy('peer-b');
    act(() => s.result.current.cancelTakeover());
    expect(s.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(s.result.current.pendingTakeover).toBeNull();
  });

  it('declining a camera take-over leaves the camera alone', () => {
    const s = setup({ spotlightHolderId: 'peer-b', cameraEnabled: true });
    act(() => s.result.current.spotlightCamera());
    s.busy('peer-b');
    expect(s.result.current.pendingTakeover?.kind).toBe('camera');
    act(() => s.result.current.cancelTakeover());
    expect(s.stopScreenShare).not.toHaveBeenCalled();
  });
});
