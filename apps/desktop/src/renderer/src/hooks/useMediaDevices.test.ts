import { describe, expect, it } from 'vitest';
import { deviceOptions, splitDevices } from './useMediaDevices';

const device = (kind: MediaDeviceKind, deviceId: string, label = ''): Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'> => ({ kind, deviceId, label });

describe('splitDevices', () => {
  it("skips Chromium's default pseudo-device, which our System Default row already is", () => {
    const lists = splitDevices([
      device('audioinput', 'default', 'Default - Headset'),
      device('audioinput', 'communications', 'Communications - Headset'),
      device('audioinput', 'mic-1', 'Headset'),
      device('audiooutput', 'default', 'Default - Speakers'),
      device('audiooutput', 'spk-1', 'Speakers'),
    ]);
    expect(lists.inputs.map((d) => d.deviceId)).toEqual(['communications', 'mic-1']);
    expect(lists.outputs.map((d) => d.deviceId)).toEqual(['spk-1']);
  });

  it('names an unlabelled device by its kind and position', () => {
    const lists = splitDevices([device('audioinput', 'a'), device('videoinput', 'b'), device('audiooutput', 'c')]);
    expect(lists).toEqual({
      inputs: [{ deviceId: 'a', label: 'Microphone 1' }],
      outputs: [{ deviceId: 'c', label: 'Speaker 1' }],
      videoInputs: [{ deviceId: 'b', label: 'Camera 1' }],
    });
  });
});

describe('deviceOptions', () => {
  it('puts System Default first, as the empty id', () => {
    expect(deviceOptions([{ deviceId: 'mic-1', label: 'Headset' }])).toEqual([
      { value: '', label: 'System Default' },
      { value: 'mic-1', label: 'Headset' },
    ]);
  });
});
