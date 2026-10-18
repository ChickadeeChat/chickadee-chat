// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPresence } from '../lib/presence';
import { store, writeSettings } from '../lib/settings';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { SelfTile } from './SelfTile';

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

// The real tile builds an audio graph; this checks what the self tile selects for it.
vi.mock('./ParticipantTile', () => ({
  ParticipantTile: (p: { displayName: string; role: string | null; statusEmoji: string; statusText: string; cameraOn: boolean }) => (
    <span data-camera={p.cameraOn}>{`${p.displayName}|${p.role}|${p.statusEmoji}${p.statusText}`}</span>
  ),
}));

const props = { muted: false, deafened: false, windowVisible: true, onSpotlight: vi.fn() };

beforeEach(() => {
  capture.reset();
  resetPresence();
  writeSettings({ displayName: 'Alice', customStatusEmoji: '🎮', customStatusText: 'ranked', spaces: [], activeSpaceId: null });
});
afterEach(cleanup);

describe('SelfTile', () => {
  it('renders our name, crown and status from the stores', () => {
    const { container } = render(<SelfTile {...props} />);
    expect(container.textContent).toBe('Alice|null|🎮ranked');

    act(() => writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: store.getUserId(), rooms: [] }], activeSpaceId: 's' }));
    expect(container.textContent).toBe('Alice|owner|🎮ranked');

    act(() => writeSettings({ displayName: 'Alicia', customStatusText: '' }));
    expect(container.textContent).toBe('Alicia|owner|🎮');
  });

  it('shows our camera as on while capture holds one', () => {
    const { container } = render(<SelfTile {...props} />);
    const camera = (): string | null | undefined => container.querySelector('span')?.getAttribute('data-camera');
    expect(camera()).toBe('false');

    act(() => capture.set({ camera: { getVideoTracks: () => [] } as unknown as MediaStream }));
    expect(camera()).toBe('true');
  });
});
