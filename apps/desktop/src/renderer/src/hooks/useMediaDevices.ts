import { useSyncExternalStore } from 'react';
import { createModuleStore } from '../lib/moduleStore';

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
  /** Chromium's `default` pseudo-device labels minus their `Default - ` prefix: the device Windows routes System Default to. */
  defaultInput?: string;
  defaultOutput?: string;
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
  let defaultInput: string | undefined;
  let defaultOutput: string | undefined;
  for (const d of devices) {
    if (d.deviceId === 'default') {
      const name = d.label.replace(/^Default - /, '') || undefined;
      if (d.kind === 'audioinput') defaultInput = name;
      else if (d.kind === 'audiooutput') defaultOutput = name;
      continue;
    }
    if (d.kind === 'audioinput') {
      inputs.push({ deviceId: d.deviceId, label: d.label || `Microphone ${inputs.length + 1}` });
    } else if (d.kind === 'audiooutput') {
      outputs.push({ deviceId: d.deviceId, label: d.label || `Speaker ${outputs.length + 1}` });
    } else if (d.kind === 'videoinput') {
      videoInputs.push({ deviceId: d.deviceId, label: d.label || `Camera ${videoInputs.length + 1}` });
    }
  }
  return { inputs, outputs, videoInputs, defaultInput, defaultOutput };
}

const USB_ID = / \([0-9a-f]{4}:[0-9a-f]{4}\)$/i;

/**
 * Splits "Speakers (Focusrite USB Audio) (1235:8210)" into a name and its adapter, dropping Chromium's USB id.
 * A role alias is named by its role, its detail the whole device it points to, so no line holds two ` · `.
 */
export function splitDeviceLabel(label: string): { label: string; detail?: string } {
  const clean = label.replace(USB_ID, '');
  const role = /^Communications - (.+)$/.exec(clean);
  if (role) return { label: 'Communications', detail: role[1] };
  const m = /^(.+?) \((.+)\)$/.exec(clean);
  return m ? { label: m[1], detail: m[2] } : { label: clean };
}

/** A device select's options: System Default (no deviceId constraint) first, its detail naming the device Windows routes it to. */
export function deviceOptions(devices: readonly MediaDeviceOption[], defaultLabel?: string): { value: string; label: string; detail?: string }[] {
  const detail = defaultLabel?.replace(USB_ID, '');
  return [{ value: '', label: 'System Default', ...(detail ? { detail } : {}) }, ...devices.map((d) => ({ value: d.deviceId, ...splitDeviceLabel(d.label) }))];
}

const state = createModuleStore<MediaDevicesState>({ inputs: [], outputs: [], videoInputs: [], scanned: false });
let readers = 0;

async function refresh(): Promise<void> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    state.write({ ...splitDevices(devices), scanned: true });
  } catch {
    /* ignore: keep last known list */
  }
}

/** The first reader starts the scan and the last stops it; the list outlives the scan, so a reopened menu shows it at once. */
export function subscribeMediaDevices(listener: () => void): () => void {
  const off = state.subscribe(listener);
  readers += 1;
  if (readers === 1 && typeof navigator.mediaDevices?.enumerateDevices === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    void refresh();
  }
  return () => {
    off();
    readers -= 1;
    if (readers === 0) navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  };
}

// Two stable functions, so toggling `active` never churns the subscription identity.
const noSubscribe = (): (() => void) => () => {};
export const readMediaDevices = state.read;
const readHasCamera = (): boolean => {
  const { scanned, videoInputs } = state.read();
  return !scanned || videoInputs.length > 0;
};

/** Labels are only populated once mic permission is granted, so callers must acquire the mic before relying on readable ones. */
export function useMediaDevices(active = true): MediaDevicesState {
  return useSyncExternalStore(active ? subscribeMediaDevices : noSubscribe, readMediaDevices);
}

/** Optimistic until the first scan resolves, so the UI doesn't flash "No camera detected" before enumerateDevices() returns. */
export function useHasCamera(): boolean {
  return useSyncExternalStore(subscribeMediaDevices, readHasCamera);
}
