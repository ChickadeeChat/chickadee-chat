// @vitest-environment jsdom
import { Presentation } from 'lucide-react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import type { SeenPeer } from '../lib/peerBoxes';
import { resetPresence, writePresence } from '../lib/presence';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { readToasts, resetToasts } from '../lib/toasts';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { subscribeOutbox, type OutboxMessage } from '../lib/outbox';
import { writeSettings } from '../lib/settings';
import { cancelTakeover, confirmTakeover, readPendingTakeover, resetStageSlot, spotlightCamera } from '../lib/stageSlot';
import { useStageSlotSync } from './useStageSlotSync';
import type { MessageListener, SignalingState } from './useSignaling';

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

const peers = [
  { id: 'peer-b', displayName: 'Bob' },
  { id: 'peer-c', displayName: 'Cara' },
] as unknown as SeenPeer[];

let unsubscribeOutbox = () => {};

afterEach(() => {
  cleanup();
  unsubscribeOutbox();
});

beforeEach(() => {
  capture.reset();
  resetToasts();
  resetPresence();
  resetStageSlot();
  resetCurrentRoom();
  writePresence((s) => ({ ...s, peers }));
  writeSettings({
    spaces: [{ id: 's', name: 'S', rooms: [{ id: 'room-1', label: 'One', icon: 'i' }, { id: 'room-2', label: 'Two', icon: 'i' }] }],
    activeSpaceId: 's',
  });
});

/** Stage fields that arrive as presence rather than as the hook's arguments. */
const PRESENCE = new Set(['status', 'selfId', 'spotlightHolderId']);
type Patch = Partial<Pick<SignalingState, 'status' | 'selfId' | 'spotlightHolderId'>> & {
  currentRoomId?: string;
  sharingScreen?: boolean;
  cameraEnabled?: boolean;
};
const pickPresence = (patch: Patch) => Object.fromEntries(Object.entries(patch).filter(([key]) => PRESENCE.has(key)));
/** The capture fields a patch carries, as the module holds them. */
const captureOf = ({ sharingScreen, cameraEnabled }: Patch) => ({
  ...(sharingScreen !== undefined && { screen: sharingScreen ? ({} as MediaStream) : null }),
  ...(cameraEnabled !== undefined && { camera: cameraEnabled ? ({} as MediaStream) : null }),
});

function setup(initial: Patch = {}) {
  writePresence((s) => ({ ...s, status: 'connected', selfId: 'self', spotlightHolderId: null, ...pickPresence(initial) }));
  joinRoom('room-1');
  let listener: MessageListener | null = null;
  const sent: OutboxMessage[] = [];
  const claims = () => sent.filter((m) => m.type === 'claim-spotlight');
  const releases = () => sent.filter((m) => m.type === 'release-spotlight');
  unsubscribeOutbox = subscribeOutbox((m) => sent.push(m));
  const subscribe = (l: MessageListener) => {
    listener = l;
    return () => {};
  };
  capture.set(captureOf(initial));
  renderHook(() => useStageSlotSync(subscribe));
  const update = (patch: Patch) =>
    act(() => {
      writePresence((s) => ({ ...s, ...pickPresence(patch) }));
      capture.set(captureOf(patch));
      if (patch.currentRoomId) joinRoom(patch.currentRoomId);
    });
  const busy = (holderId: string) => act(() => listener?.({ type: 'spotlight-busy', holderId }));
  return { sent, claims, releases, stopScreenShare: capture.stopScreenShare, update, busy };
}

describe('useStageSlotSync', () => {
  it('claims the stage when a share starts and releases it when the share stops', () => {
    const s = setup();
    s.update({ sharingScreen: true });
    expect(s.claims()).toEqual([{ type: 'claim-spotlight', kind: 'screen', force: undefined }]);
    s.update({ spotlightHolderId: 'self' });
    s.update({ sharingScreen: false });
    expect(s.releases()).toHaveLength(1);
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
    act(() => spotlightCamera());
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
    s.sent.length = 0;
    s.update({ currentRoomId: 'room-2', spotlightHolderId: null });
    expect(s.claims()).toEqual([{ type: 'claim-spotlight', kind: 'screen', force: undefined }]);
  });

  it('offers a take-over when the claim is busy, and confirming forces it', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.busy('peer-b');
    expect(readPendingTakeover()).toEqual({ kind: 'screen', holderName: 'Bob' });
    act(() => confirmTakeover());
    expect(s.claims().at(-1)).toEqual({ type: 'claim-spotlight', kind: 'screen', force: true });
    expect(readPendingTakeover()).toBeNull();
  });

  it('closes the take-over prompt when its share ends, so confirming it claims nothing', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.busy('peer-b');
    // The OS "Stop sharing" bar, or the source window closing, ends the share under the open prompt.
    s.update({ sharingScreen: false });
    expect(readPendingTakeover()).toBeNull();
    s.sent.length = 0;
    act(() => confirmTakeover());
    expect(s.claims()).toEqual([]);
  });

  it('closes a camera take-over prompt when the camera turns off', () => {
    const s = setup({ spotlightHolderId: 'peer-b', cameraEnabled: true });
    act(() => spotlightCamera());
    s.busy('peer-b');
    expect(readPendingTakeover()?.kind).toBe('camera');
    s.update({ cameraEnabled: false });
    expect(readPendingTakeover()).toBeNull();
  });

  it('declining a screen take-over stops the share', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.busy('peer-b');
    act(() => cancelTakeover());
    expect(s.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(readPendingTakeover()).toBeNull();
  });

  it('declining a camera take-over leaves the camera alone', () => {
    const s = setup({ spotlightHolderId: 'peer-b', cameraEnabled: true });
    act(() => spotlightCamera());
    s.busy('peer-b');
    expect(readPendingTakeover()?.kind).toBe('camera');
    act(() => cancelTakeover());
    expect(s.stopScreenShare).not.toHaveBeenCalled();
  });

  // Lifecycle hunt L3: passes once a share whose stage went to someone else during a reconnect is stopped or claims again, as after a room switch.
  it.fails('stops or re-claims a share whose stage went to someone else while we reconnected', () => {
    const s = setup();
    s.update({ sharingScreen: true });
    s.update({ spotlightHolderId: 'self' });
    s.update({ status: 'reconnecting' });
    s.sent.length = 0;
    s.update({ status: 'connected', selfId: 'self-2', spotlightHolderId: 'peer-b' });

    expect(s.stopScreenShare.mock.calls.length + s.claims().length).toBeGreaterThan(0);
  });

  // Lifecycle hunt L6: passes once a busy reply that lands after its share ended opens no prompt.
  it.fails('opens no take-over prompt when the busy reply lands after the share ended', () => {
    const s = setup({ spotlightHolderId: 'peer-b' });
    s.update({ sharingScreen: true });
    s.update({ sharingScreen: false });
    s.busy('peer-b');

    expect(readPendingTakeover()).toBeNull();
  });

  // Lifecycle hunt L6: passes once the prompt is raised for the kind of the claim the busy reply answers.
  it.fails('offers a camera take-over when a spotlighted camera follows us into a room whose stage is taken', () => {
    const s = setup({ cameraEnabled: true });
    act(() => spotlightCamera());
    s.update({ spotlightHolderId: 'self' });
    s.update({ currentRoomId: 'room-2' });
    expect(s.claims().at(-1)).toEqual({ type: 'claim-spotlight', kind: 'camera', force: undefined });
    s.update({ spotlightHolderId: 'peer-c' });
    s.busy('peer-c');

    expect(readPendingTakeover()?.kind).toBe('camera');
  });
});
