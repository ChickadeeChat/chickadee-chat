// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resetPresence, writePresence } from '../../lib/presence';
import { readSetting, writeSettings } from '../../lib/settings';
import { ConnectionTab } from './ConnectionTab';

afterEach(cleanup);

beforeEach(() => {
  resetPresence();
  writeSettings({
    activeSpaceId: 'space-1',
    spaces: [
      { id: 'space-1', name: 'Lounge', rooms: [], fallbackSignalingUrls: ['wss://b.example'] },
      { id: 'space-2', name: 'Other', rooms: [] },
    ],
  });
});

describe('ConnectionTab', () => {
  it('reports the live connection from presence', () => {
    act(() => writePresence((s) => ({ ...s, status: 'connected', endpoint: 'wss://a.example', usingFallback: false })));
    render(<ConnectionTab openSectionId={null} />);
    expect(screen.getByText('Connected to a.example')).toBeTruthy();
  });

  it("saves the override to the active Space's record only", () => {
    render(<ConnectionTab openSectionId="section-connection-override" />);
    const input = document.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '  ws://192.168.1.50:8080 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const spaces = readSetting('spaces');
    expect(spaces[0].customSignalingUrl).toBe('ws://192.168.1.50:8080');
    expect(spaces[1].customSignalingUrl).toBeUndefined();
  });
});
