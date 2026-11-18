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
  percent: number;
  error: string | null;
  /** The incoming version's CHANGELOG section, in parseChangelog() format, or null. */
  releaseNotes: string | null;
}

const IDLE_STATE: AppUpdateState = {
  status: 'idle',
  version: null,
  percent: 0,
  error: null,
  releaseNotes: null,
};

export interface AppUpdateActions {
  check: () => void;
  download: () => void;
  install: () => void;
  /** Hides the floating card, keeping the update (available/downloaded only, not mid-download). */
  dismiss: () => void;
  show: () => void;
}

/**
 * A no-op on portable/dev builds: preload always defines window.chickadee.update
 * but main never emits there, so status simply stays 'idle' forever.
 */
export function useAppUpdate(): AppUpdateState & AppUpdateActions & { hidden: boolean } {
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
      // A failed download goes back to its card, whose Download tries again; a failed check is About's.
      update.onError((message) =>
        setState((s) => ({ ...s, status: s.status === 'downloading' ? 'available' : 'error', error: message })),
      ),
      update.onDownloadProgress(({ percent }) =>
        setState((s) => ({ ...s, status: 'downloading', percent })),
      ),
      update.onDownloaded(({ version }) =>
        setState((s) => ({ ...s, status: 'downloaded', version, percent: 100 })),
      ),
    ];
    // A reload, a crash recovery included, starts idle; an event that beat the answer is newer.
    void update.state().then((found) => {
      if (found) setState((s) => (s.status === 'idle' ? { ...s, ...found, percent: found.status === 'downloaded' ? 100 : 0 } : s));
    });
    return () => unsubs.forEach((unsub) => unsub());
  }, []);

  return {
    ...state,
    hidden,
    check: () => window.chickadee?.update?.check(),
    download: () => {
      setState((s) => ({ ...s, status: 'downloading', percent: 0, error: null }));
      void window.chickadee?.update?.download();
    },
    install: () => window.chickadee?.update?.install(),
    dismiss: () => {
      if (state.status !== 'downloading') setHidden(true);
    },
    show: () => setHidden(false),
  };
}
