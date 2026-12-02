import { FolderX } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { useFolderBrowserTarget } from '../hooks/useFolderBrowserTarget';
import type { FileTransfers } from '../hooks/useFileTransfers';
import { closeFolderBrowser } from '../lib/folderBrowser';
import { usePersonReach } from '../lib/personReach';
import { showToast } from '../lib/toasts';

const SharedFolderBrowser = lazy(() =>
  import('./SharedFolderBrowser').then((m) => ({ default: m.SharedFolderBrowser })),
);

interface FolderBrowserHostProps {
  loadCatalog: FileTransfers['loadCatalog'];
  download: FileTransfers['download'];
  poll: boolean;
}

/** The peer's shared folder, open over the shell wherever a row or menu asked for it. */
export function FolderBrowserHost({ loadCatalog, download, poll }: FolderBrowserHostProps): React.JSX.Element | null {
  const target = useFolderBrowserTarget();
  const { browsable } = usePersonReach(target?.userId ?? '');
  // The browser closes when its host stops being browsable.
  useEffect(() => {
    if (!target || browsable) return;
    closeFolderBrowser();
    showToast(`${target.name}'s shared folder is no longer available.`, { ms: 4000, icon: FolderX });
  }, [target, browsable]);

  if (!target) return null;
  return (
    <Suspense fallback={null}>
      <SharedFolderBrowser
        key={target.userId}
        title={`${target.name}'s shared folder`}
        load={() => loadCatalog(target.userId)}
        onDownload={(items, label) => download(target.userId, target.name, items, label)}
        poll={poll}
        onClose={closeFolderBrowser}
      />
    </Suspense>
  );
}
