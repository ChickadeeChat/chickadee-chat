import { useEffect, useRef, useState } from 'react';
import type { UpdateSnapshot } from '../../../ipc/channels';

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
  show: () => void;
}

/**
 * Downloads a found update in the background whenever `inRoom` is false.
 * A no-op on portable/dev builds: preload always defines window.chickadee.update
 * but main never emits there, so status simply stays 'idle' forever.
 */
export function useAppUpdate(inRoom: boolean): AppUpdateState & AppUpdateActions & { hidden: boolean } {
  const [state, setState] = useState<AppUpdateState>(IDLE_STATE);
  const [hidden, setHidden] = useState(false);
  const pushed = useRef(false);

  useEffect(() => {
    const update = window.chickadee?.update;
    if (!update) return;
    const unsub = update.onChanged((snapshot) => {
      pushed.current = true;
      setState(snapshot);
      if (snapshot.status === 'available') setHidden(false);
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

  return {
    ...state,
    hidden,
    check: () => window.chickadee?.update?.check(),
    install: () => window.chickadee?.update?.install(),
    dismiss: () => setHidden(true),
    show: () => setHidden(false),
  };
}
