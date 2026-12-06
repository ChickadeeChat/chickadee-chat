// The in-app signaling server as main reports it: main owns it, this is the window's one copy.

import { useSyncExternalStore } from 'react';
import { isLoopbackEndpoint } from '@chickadee/shared';
import type { LocalSignalingStatus, ServedSnapshot } from '../../../ipc/channels';
import { Power } from 'lucide-react';
import { onSettingChange, readSetting, store, writeSetting } from './settings';
import { patchSpace, readSpace } from './spaceRecord';
import { servedSnapshotPatch } from './spaceSync';
import { showToast } from './toasts';

export const HOSTING_DOWN = "Hosting isn't running · see Settings → Connection";

/** A Space we own that is neither hosted here nor pinned, as a hosted one comes back from Import: no code can fix that. */
export const UNHOMED = 'This Space names no server · pick Where it lives in Space Settings';

/** What the gave-up error says: our own server down, else someone's host gone. */
export function lostConnectionText(trying: string, ownerMismatch = false, unhomed = false): string {
  // Pasting the code again resets the owner pin (`addSpace`), as on a first join.
  if (ownerMismatch) return "Owner changed while you were away · Paste the Space's code again";
  if (unhomed) return UNHOMED;
  return isLoopbackEndpoint(trying) ? HOSTING_DOWN : "Can't reach this Space's host. Retrying…";
}

/** A hosted Space whose code only people on this network can use. 'checking' is not yet known. */
export function onlyLan(status: LocalSignalingStatus, hostAddress: string): boolean {
  return status.running && !hostAddress.trim() && status.ipv6 !== 'open' && (status.reach === 'unmapped' || status.reach === 'lan' || status.reach === 'off');
}

const IDLE: LocalSignalingStatus = { running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null };

let status = IDLE;
const listeners = new Set<() => void>();

function apply(next: LocalSignalingStatus): void {
  status = next;
  // The one place a scanned port is saved: a saved port is never replaced, since codes and router mappings name it.
  if (next.running && next.port && readSetting('hostPort') === 0) writeSetting('hostPort', next.port);
  for (const listener of listeners) listener();
}

export const readLocalHost = (): LocalSignalingStatus => status;

export function subscribeLocalHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useLocalHost = (): LocalSignalingStatus => useSyncExternalStore(subscribeLocalHost, readLocalHost);

/** Answers after main has caught up with every settings save sent before the call. */
export async function refreshLocalHost(): Promise<LocalSignalingStatus> {
  const next = await window.chickadee?.localSignaling?.status();
  if (next) apply(next);
  return status;
}

/** Offered when hosting starts: a hosted Space is joinable only while this PC runs Chickadee. */
export function offerLaunchOnStartup(): void {
  if (readSetting('launchOnStartup')) return;
  showToast('Friends can join while Chickadee runs', {
    info: true,
    ms: 15_000,
    icon: Power,
    action: {
      label: 'Start with Windows',
      icon: Power,
      run: () => {
        writeSetting('launchOnStartup', true);
        writeSetting('startMinimized', true);
      },
    },
  });
}

// A host-only PC comes back windowless after a reboot only through the login item.
onSettingChange('hostOnly', (on) => {
  if (on) writeSetting('launchOnStartup', true);
});

function receiveServed(batch: ServedSnapshot[]): void {
  const userId = store.getUserId();
  const fp = readSetting('hostTls').fp;
  for (const { spaceId, snap } of batch) {
    const space = readSpace(spaceId);
    const patch = space && servedSnapshotPatch(space, snap, userId, fp);
    if (patch) patchSpace(spaceId, patch);
  }
}

window.chickadee?.localSignaling?.onStatus(apply);
void refreshLocalHost();
window.chickadee?.localSignaling?.onServedSnapshots(receiveServed);
// After subscribing, since pushes before then were lost; the claim makes this renderer the records' writer.
void window.chickadee?.localSignaling?.claimServedRecords().then(receiveServed);
