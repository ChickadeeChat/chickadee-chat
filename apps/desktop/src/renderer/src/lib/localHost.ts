// The in-app signaling server as main reports it: main owns it, this is the window's one copy.

import { useSyncExternalStore } from 'react';
import { endpointLabel, isLoopbackEndpoint, normalizeEndpoint } from '@chickadee/shared';
import type { LocalSignalingStatus } from '../../../ipc/channels';
import { Power } from 'lucide-react';
import { readSetting, writeSetting } from './settings';
import { showToast } from './toasts';

export const HOSTING_DOWN = "Hosting isn't running · see Settings → Connection";

/** What the gave-up error says: the signaling server on the build default (checked first, since dev's default is loopback too), else our own server down, else someone's host gone. */
export function lostConnectionText(endpoints: readonly string[], trying: string, defaultUrl: string, ownerMismatch = false): string {
  // Pasting the code again resets the owner pin (`addSpace`), as on a first join.
  if (ownerMismatch) return "Owner changed while you were away · Paste the Space's code again";
  if (normalizeEndpoint(defaultUrl) === endpoints[0]) {
    return endpoints.length > 1 ? `No signaling server reachable. Retrying ${endpointLabel(trying)}…` : 'Lost connection to the signaling server. Retrying…';
  }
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

window.chickadee?.localSignaling?.onStatus(apply);
void refreshLocalHost();
