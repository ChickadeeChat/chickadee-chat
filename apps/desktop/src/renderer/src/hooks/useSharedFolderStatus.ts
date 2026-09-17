import { useEffect, useState } from 'react';
import type { SharedFolderStatus } from '../../../ipc/channels';

/**
 * Main's view of this client's share, refreshed whenever main says it changed
 * (every setting the share depends on pushes that). `scan` asks for counts,
 * which builds the index; without it this only checks the folder.
 */
export function useSharedFolderStatus(scan: boolean): SharedFolderStatus | null {
  const [status, setStatus] = useState<SharedFolderStatus | null>(null);
  useEffect(() => {
    const bridge = window.chickadee?.sharedFolder;
    if (!bridge) return;
    let live = true;
    const refresh = (): void => {
      void bridge
        .status(scan)
        .then((next) => {
          if (live) setStatus(next);
        })
        .catch(() => undefined);
    };
    refresh();
    const unsubscribe = bridge.onChanged(refresh);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [scan]);
  return status;
}
