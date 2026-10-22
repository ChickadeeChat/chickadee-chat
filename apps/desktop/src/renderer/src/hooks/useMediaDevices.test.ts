import { describe, expect, it } from 'vitest';
import { deviceOptions, splitDeviceLabel, splitDevices } from './useMediaDevices';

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
      defaultInput: undefined,
      defaultOutput: undefined,
    });
  });

  it('records the default pseudo-devices labels without their prefix', () => {
    const lists = splitDevices([
      device('audioinput', 'default', 'Default - Microphone (Focusrite USB Audio)'),
      device('audiooutput', 'default', 'Default - Speakers (Focusrite USB Audio)'),
    ]);
    expect(lists.defaultInput).toBe('Microphone (Focusrite USB Audio)');
    expect(lists.defaultOutput).toBe('Speakers (Focusrite USB Audio)');
  });
});

describe('splitDeviceLabel', () => {
  it('splits a trailing parenthesised adapter into the detail', () => {
    expect(splitDeviceLabel('Speakers (Focusrite USB Audio)')).toEqual({ label: 'Speakers', detail: 'Focusrite USB Audio' });
  });

  it('names the communications device by its role, the device it points to as the detail', () => {
    expect(splitDeviceLabel('Communications - Speakers (Focusrite USB Audio) (1235:8210)')).toEqual({
      label: 'Communications',
      detail: 'Speakers (Focusrite USB Audio)',
    });
  });

  it('drops a trailing USB id', () => {
    expect(splitDeviceLabel('Microphone (Focusrite USB Audio) (1235:8210)')).toEqual({ label: 'Microphone', detail: 'Focusrite USB Audio' });
  });

  it('leaves a bare name without a detail key', () => {
    expect(splitDeviceLabel('Headset')).toEqual({ label: 'Headset' });
  });
});

describe('deviceOptions', () => {
  it('puts System Default first, as the empty id', () => {
    expect(deviceOptions([{ deviceId: 'mic-1', label: 'Headset' }])).toEqual([
      { value: '', label: 'System Default' },
      { value: 'mic-1', label: 'Headset' },
    ]);
  });

  it("names System Default's detail after the device Windows routes it to, and splits device rows", () => {
    expect(deviceOptions([{ deviceId: 'spk-1', label: 'Speakers (Focusrite USB Audio)' }], 'Headset (Realtek) (0bda:4014)')).toEqual([
      { value: '', label: 'System Default', detail: 'Headset (Realtek)' },
      { value: 'spk-1', label: 'Speakers', detail: 'Focusrite USB Audio' },
    ]);
    expect(deviceOptions([], 'Headset')[0]).toEqual({ value: '', label: 'System Default', detail: 'Headset' });
  });
});
