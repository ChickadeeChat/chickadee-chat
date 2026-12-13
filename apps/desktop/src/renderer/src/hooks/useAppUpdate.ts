import { useSyncExternalStore } from 'react';
import {
  check,
  dismiss,
  download,
  install,
  readAppUpdate,
  readUpdateView,
  show,
  subscribeAppUpdate,
  update,
  type AppUpdateState,
} from '../lib/appUpdate';
import type * as store from '../lib/appUpdate';
import { useCurrentRoom } from './useCurrentRoom';

export type AppUpdateActions = Pick<typeof store, 'check' | 'download' | 'install' | 'dismiss' | 'show' | 'update'>;

/**
 * Every update surface reads the module store in `lib/appUpdate.ts` through this.
 * The store downloads a found update in the background whenever the user is outside a room;
 * the downloaded card waits during a call until the user leaves or asks for it.
 * A no-op on portable/dev builds: preload always defines window.chickadee.update
 * but main never emits there, so status simply stays 'idle' forever.
 */
export function useAppUpdate(): AppUpdateState &
  AppUpdateActions & { ready: boolean; cardShown: boolean; arrowShown: boolean; updateLabel: string } {
  const state = useSyncExternalStore(subscribeAppUpdate, readAppUpdate);
  const view = useSyncExternalStore(subscribeAppUpdate, readUpdateView);
  const inRoom = useCurrentRoom() !== null;
  const ready = state.status === 'downloaded';
  const cardShown = ready && (view === 'summoned' || (view === 'auto' && !inRoom));

  return {
    ...state,
    ready,
    cardShown,
    arrowShown: ready && !cardShown,
    updateLabel: ready ? 'Restart & Update' : 'Update',
    check,
    download,
    install,
    update,
    dismiss,
    show,
  };
}
