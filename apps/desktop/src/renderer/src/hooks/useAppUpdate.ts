import { useEffect, useRef, useState } from 'react';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { useCurrentRoom } from './useCurrentRoom';

export type UpdateStatus = 'idle' | UpdateSnapshot['status'];

export type AppUpdateState = Omit<UpdateSnapshot, 'status'> & {
  status: UpdateStatus;
};

const IDLE_STATE: AppUpdateState = {
  status: 'idle',
  version: null,
  error: null,
  releaseNotes: null,
};

export interface AppUpdateActions {
  check: () => void;
  install: () => void;
  /** Hides the downloaded update's card, keeping the update. */
  dismiss: () => void;
  /** Shows the card, during a call too, until the user next changes room, a switch straight to another included. */
  show: () => void;
}

/**
 * Downloads a found update in the background whenever the user is outside a room.
 * The downloaded card waits during a call until the user leaves or asks for it.
 * A no-op on portable/dev builds: preload always defines window.chickadee.update
 * but main never emits there, so status simply stays 'idle' forever.
 */
export function useAppUpdate(): AppUpdateState & AppUpdateActions & { cardShown: boolean } {
  const room = useCurrentRoom();
  const inRoom = room !== null;
  const [state, setState] = useState<AppUpdateState>(IDLE_STATE);
  const [view, setView] = useState<'auto' | 'dismissed' | 'summoned'>('auto');
  const pushed = useRef(false);

  useEffect(() => {
    const update = window.chickadee?.update;
    if (!update) return;
    const unsub = update.onChanged((snapshot) => {
      pushed.current = true;
      setState(snapshot);
      if (snapshot.status === 'available') setView('auto');
    });
    // A reload, a crash recovery included, starts idle; a push that beat the answer is newer.
    void update.state().then((snapshot) => {
      if (snapshot && !pushed.current) setState(snapshot);
    });
    return unsub;
  }, []);

  // Never in a room: an Electron bump is ~110 MB against the call's downlink. Main refuses a second ask while one runs.
  useEffect(() => {
    if (state.status !== 'available' || state.error || inRoom) return;
    void window.chickadee?.update?.download();
  }, [state.status, state.error, inRoom]);

  useEffect(() => {
    setView((v) => (v === 'summoned' ? 'auto' : v));
  }, [room]);

  return {
    ...state,
    cardShown: state.status === 'downloaded' && (view === 'summoned' || (view === 'auto' && !inRoom)),
    check: () => window.chickadee?.update?.check(),
    install: () => window.chickadee?.update?.install(),
    dismiss: () => setView('dismissed'),
    show: () => setView('summoned'),
  };
}
