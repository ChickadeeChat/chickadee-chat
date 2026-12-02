import { useEffect, useState } from 'react';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'not-available'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface AppUpdateState {
  status: UpdateStatus;
  version: string | null;
  error: string | null;
  /** The incoming version's CHANGELOG section, in parseChangelog() format, or null. */
  releaseNotes: string | null;
}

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

  useEffect(() => {
    const update = window.chickadee?.update;
    if (!update) return;
    const unsubs = [
      update.onChecking(() => setState((s) => ({ ...s, status: 'checking', error: null }))),
      update.onAvailable(({ version, releaseNotes }) => {
        setState((s) => ({ ...s, status: 'available', version, error: null, releaseNotes }));
        setHidden(false);
      }),
      update.onNotAvailable(() => setState((s) => ({ ...s, status: 'not-available', error: null }))),
      // A failed download goes back to 'available' and waits for the next find to retry; a failed check is About's.
      update.onError((message) =>
        setState((s) => ({ ...s, status: s.status === 'downloading' ? 'available' : 'error', error: message })),
      ),
      update.onDownloaded(({ version }) => setState((s) => ({ ...s, status: 'downloaded', version }))),
    ];
    // A reload, a crash recovery included, starts idle; an event that beat the answer is newer.
    void update.state().then((found) => {
      if (found) setState((s) => (s.status === 'idle' ? { ...s, ...found } : s));
    });
    return () => unsubs.forEach((unsub) => unsub());
  }, []);

  // Never in a room: an Electron bump is ~110 MB against the call's downlink.
  useEffect(() => {
    if (state.status !== 'available' || state.error || inRoom) return;
    setState((s) => ({ ...s, status: 'downloading', error: null }));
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
