import { useEffect, useRef, useState } from 'react';
import type { UpdateSnapshot } from '../../../ipc/channels';
import { openModal } from '../lib/modals';
import { useCurrentRoom } from './useCurrentRoom';

export type UpdateStatus = 'idle' | UpdateSnapshot['status'];

export type AppUpdateState = Omit<UpdateSnapshot, 'status'> & {
  status: UpdateStatus;
};

const download = (): void => void window.chickadee?.update?.download();

const IDLE_STATE: AppUpdateState = {
  status: 'idle',
  version: null,
  error: null,
  releaseNotes: null,
};

export interface AppUpdateActions {
  check: () => void;
  /** Starts the download now, in a call too. */
  download: () => void;
  install: () => void;
  /** Hides the downloaded update's card, keeping the update. */
  dismiss: () => void;
  /** Shows the card, during a call too, until the user next changes room, a switch straight to another included. */
  show: () => void;
  /** Installs a downloaded update, else opens About and checks. */
  update: () => void;
}

/**
 * Downloads a found update in the background whenever the user is outside a room.
 * The downloaded card waits during a call until the user leaves or asks for it.
 * A no-op on portable/dev builds: preload always defines window.chickadee.update
 * but main never emits there, so status simply stays 'idle' forever.
 */
export function useAppUpdate(): AppUpdateState & AppUpdateActions & { ready: boolean; cardShown: boolean; arrowShown: boolean } {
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
    download();
  }, [state.status, state.error, inRoom]);

  useEffect(() => {
    setView((v) => (v === 'summoned' ? 'auto' : v));
  }, [room]);

  const ready = state.status === 'downloaded';
  const cardShown = ready && (view === 'summoned' || (view === 'auto' && !inRoom));
  const check = (): void => void window.chickadee?.update?.check();
  const install = (): void => void window.chickadee?.update?.install();

  return {
    ...state,
    ready,
    cardShown,
    arrowShown: ready && !cardShown,
    check,
    download,
    install,
    update: () => {
      if (ready) {
        install();
        return;
      }
      openModal({ kind: 'about', tab: 'about' });
      check();
    },
    dismiss: () => setView('dismissed'),
    show: () => setView('summoned'),
  };
}
