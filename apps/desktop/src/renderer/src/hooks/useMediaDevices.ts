import { useEffect, useState } from 'react';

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

/** Labels are only populated once mic permission is granted, so callers must acquire the mic before relying on readable ones. */
export function useMediaDevices(enabled: boolean): MediaDevicesState {
  const [state, setState] = useState<MediaDevicesState>({ inputs: [], outputs: [], videoInputs: [], scanned: false });

  useEffect(() => {
    if (!enabled || !navigator.mediaDevices?.enumerateDevices) return;

    let cancelled = false;
    const refresh = async (): Promise<void> => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        setState({ ...splitDevices(devices), scanned: true });
      } catch {
        /* ignore — keep last known list */
      }
    };

    void refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener('devicechange', refresh);
    };
  }, [enabled]);

  return state;
}
