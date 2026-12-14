import type { UpdateSnapshot } from '../../../ipc/channels';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { openModal } from './modals';
import { createModuleStore, sameFields } from './moduleStore';

export type UpdateStatus = 'idle' | UpdateSnapshot['status'];

export type AppUpdateState = Omit<UpdateSnapshot, 'status'> & {
  status: UpdateStatus;
};

type CardView = 'auto' | 'dismissed' | 'summoned';

const IDLE_STATE: AppUpdateState = {
  status: 'idle',
  version: null,
  error: null,
  releaseNotes: null,
};

const appUpdate = createModuleStore<{ state: AppUpdateState; view: CardView }>({ state: IDLE_STATE, view: 'auto' }, sameFields);
let pushed = false;

export function readAppUpdate(): AppUpdateState {
  return appUpdate.read().state;
}

export function readUpdateView(): CardView {
  return appUpdate.read().view;
}

export const subscribeAppUpdate = appUpdate.subscribe;

function setSnapshot(snapshot: AppUpdateState, fromPush: boolean): void {
  const view = fromPush && snapshot.status === 'available' ? 'auto' : appUpdate.read().view;
  appUpdate.write({ state: snapshot, view });
  downloadOutsideRoom();
}

function setView(next: CardView): void {
  appUpdate.write({ ...appUpdate.read(), view: next });
}

// Never in a room: an Electron bump is ~110 MB against the call's downlink. Main refuses a second ask while one runs.
function downloadOutsideRoom(): void {
  const { status, error } = readAppUpdate();
  if (status === 'available' && !error && readCurrentRoom() === null) download();
}

/** Starts the download now, in a call too. */
export function download(): void {
  void window.chickadee?.update?.download();
}

export function check(): void {
  void window.chickadee?.update?.check();
}

export function install(): void {
  void window.chickadee?.update?.install();
}

/** Hides the downloaded update's card, keeping the update. */
export function dismiss(): void {
  setView('dismissed');
}

/** Shows the card, during a call too, until the user next changes room, a switch straight to another included. */
export function show(): void {
  setView('summoned');
}

/** Installs a downloaded update, else opens About and checks. */
export function update(): void {
  if (readAppUpdate().status === 'downloaded') {
    install();
    return;
  }
  openModal({ kind: 'about', tab: 'about' });
  check();
}

subscribeCurrentRoom(() => {
  if (readUpdateView() === 'summoned') setView('auto');
  downloadOutsideRoom();
});

const bridge = window.chickadee?.update;
if (bridge) {
  bridge.onChanged((snapshot) => {
    pushed = true;
    setSnapshot(snapshot, true);
  });
  // A reload, a crash recovery included, starts idle; a push that beat the answer is newer.
  void bridge.state().then((snapshot) => {
    if (snapshot && !pushed) setSnapshot(snapshot, false);
  });
}
