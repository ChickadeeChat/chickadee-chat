// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react';
import { readSetting, writeSettings } from '../lib/settings';
import { AudioDeviceMenu } from './AudioDeviceMenu';

const fakeRect = { top: 100, bottom: 140, left: 200, right: 250, width: 50, height: 40, x: 200, y: 100, toJSON: () => {} } as DOMRect;

beforeEach(() => writeSettings({ muteKey: 'F1', deafenKey: 'F2' }));
afterEach(cleanup);

describe('AudioDeviceMenu', () => {
  it.each([
    ['input', 'Clear Mute keybind', 'muteKey', 'deafenKey'],
    ['output', 'Clear Deafen keybind', 'deafenKey', 'muteKey'],
  ] as const)('the %s side clears its own key', (mode, label, cleared, kept) => {
    render(<AudioDeviceMenu mode={mode} onOpenVoiceSettings={vi.fn()} onClose={vi.fn()} anchorRect={fakeRect} />);
    fireEvent.click(screen.getByLabelText(label));
    expect(readSetting(cleared)).toBe('');
    expect(readSetting(kept)).not.toBe('');
  });

  it('lists the real devices with nothing but its anchor, as in the lobby', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        enumerateDevices: vi.fn().mockResolvedValue([{ kind: 'audioinput', deviceId: 'mic-1', label: 'Headset mic' }]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    try {
      const { baseElement } = render(<AudioDeviceMenu mode="input" onOpenVoiceSettings={vi.fn()} onClose={vi.fn()} anchorRect={fakeRect} />);
      fireEvent.click(baseElement.querySelector('.custom-select__trigger')!);
      await waitFor(() => expect(baseElement.textContent).toContain('Headset mic'));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
