import { useSyncExternalStore } from 'react';

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

interface MediaDevicesState {
  inputs: MediaDeviceOption[];
  outputs: MediaDeviceOption[];
  videoInputs: MediaDeviceOption[];
  /** False until the first successful enumerateDevices() resolves. Lets callers
   * tell "not yet scanned" from "scanned and genuinely empty". */
  scanned: boolean;
}

/**
 * Chromium's `default` pseudo-device is skipped: it is exactly what our System
 * Default row selects. `communications` stays, since Windows can route it to
 * another device.
 */
export function splitDevices(devices: readonly Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'>[]): Omit<MediaDevicesState, 'scanned'> {
  const inputs: MediaDeviceOption[] = [];
  const outputs: MediaDeviceOption[] = [];
  const videoInputs: MediaDeviceOption[] = [];
  for (const d of devices) {
    if (d.deviceId === 'default') continue;
    if (d.kind === 'audioinput') {
      inputs.push({ deviceId: d.deviceId, label: d.label || `Microphone ${inputs.length + 1}` });
    } else if (d.kind === 'audiooutput') {
      outputs.push({ deviceId: d.deviceId, label: d.label || `Speaker ${outputs.length + 1}` });
    } else if (d.kind === 'videoinput') {
      videoInputs.push({ deviceId: d.deviceId, label: d.label || `Camera ${videoInputs.length + 1}` });
    }
  }
  return { inputs, outputs, videoInputs };
}

/** A device select's options: System Default (no deviceId constraint) first. */
export function deviceOptions(devices: readonly MediaDeviceOption[]): { value: string; label: string }[] {
  return [{ value: '', label: 'System Default' }, ...devices.map((d) => ({ value: d.deviceId, label: d.label }))];
}

let state: MediaDevicesState = { inputs: [], outputs: [], videoInputs: [], scanned: false };
const listeners = new Set<() => void>();

async function refresh(): Promise<void> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    state = { ...splitDevices(devices), scanned: true };
    for (const listener of listeners) listener();
  } catch {
    /* ignore: keep last known list */
  }
}

/** The first reader starts the scan and the last stops it; the list outlives the scan, so a reopened menu shows it at once. */
export function subscribeMediaDevices(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof navigator.mediaDevices?.enumerateDevices === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  };
}

// Two stable functions, so toggling `active` never churns the subscription identity.
const noSubscribe = (): (() => void) => () => {};
export const readMediaDevices = (): MediaDevicesState => state;
const readHasCamera = (): boolean => !state.scanned || state.videoInputs.length > 0;

/** Labels are only populated once mic permission is granted, so callers must acquire the mic before relying on readable ones. */
export function useMediaDevices(active = true): MediaDevicesState {
  return useSyncExternalStore(active ? subscribeMediaDevices : noSubscribe, readMediaDevices);
}

/** Optimistic until the first scan resolves, so the UI doesn't flash "No camera detected" before enumerateDevices() returns. */
export function useHasCamera(): boolean {
  return useSyncExternalStore(subscribeMediaDevices, readHasCamera);
}
