import { useSyncExternalStore } from 'react';
import { readFolderBrowser, subscribeFolderBrowser } from '../lib/folderBrowser';

/** Whose shared folder is open, for render. */
export function useFolderBrowserTarget(): ReturnType<typeof readFolderBrowser> {
  return useSyncExternalStore(subscribeFolderBrowser, readFolderBrowser);
}
