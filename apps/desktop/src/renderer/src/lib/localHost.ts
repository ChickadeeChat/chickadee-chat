// The in-app signaling server as main reports it: main owns it, this is the window's one copy.

import { useSyncExternalStore } from 'react';
import type { LocalSignalingStatus } from '../../../ipc/channels';
import { readSetting, writeSetting } from './settings';

const IDLE: LocalSignalingStatus = { running: false, port: null, urls: [], error: null };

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

window.chickadee?.localSignaling?.onStatus(apply);
void refreshLocalHost();
