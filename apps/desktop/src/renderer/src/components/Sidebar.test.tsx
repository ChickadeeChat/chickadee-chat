// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { Room, SpaceInfo } from '@chickadee/shared';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence } from '../lib/presence';
import { deleteRoom } from '../lib/rooms';
import { store, writeSettings } from '../lib/settings';
import { Sidebar } from './Sidebar';

afterEach(cleanup);

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  joinRoom('general');
  writeSettings({ displayName: 'Zed', accentColor: '#123456', avatarDataUrl: null, status: 'online', compactMode: false, spaces: [{ ...space, ownerId: store.getUserId() }], activeSpaceId: 'space-1' });
  joinRoom('general');
});

const general: Room = { id: 'general', label: 'General', icon: 'hash' } as Room;
const space: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [general] };

const props = {
  rooms: [general],
  onCreateRoom: vi.fn(),
  onRoomSettings: vi.fn(),
  users: [],
  online: true,
  onOpenSettings: vi.fn(),
  spaces: [space],
  activeSpaceId: 'space-1',
  onSelectSpace: vi.fn(),
  onCreateSpace: vi.fn(),
  onJoinSpace: vi.fn(),
  onDeleteSpace: vi.fn(),
  onSpaceSettings: vi.fn(),
  micEnabled: true,
  hasMic: true,
  onToggleMic: vi.fn(),
  deafened: false,
  onToggleDeafen: vi.fn(),
  arrivedUserIds: new Set<string>(),
  mutedUserIds: new Set<string>(),
  onTogglePeerMute: vi.fn(),
};

describe('Sidebar', () => {
  it('draws our own entry in the room we are in from the stored profile', () => {
    const { container } = render(<Sidebar {...props} />);
    const strip = () => container.querySelector('.room-row__avatar-strip')!;
    expect(strip().textContent).toBe('Z');
    expect(strip().innerHTML).toContain('rgb(18, 52, 86)');

    act(() => writeSettings({ displayName: 'Yan', accentColor: '#654321' }));
    expect(strip().textContent).toBe('Y');
    expect(strip().innerHTML).toContain('rgb(101, 67, 33)');
  });

  it('closes a room menu when its room is deleted underneath it', () => {
    const { container, rerender } = render(<Sidebar {...props} />);
    fireEvent.contextMenu(container.querySelector('.room-row__main')!);
    expect(container.textContent).toContain('Delete room');

    act(() => deleteRoom('general'));
    rerender(<Sidebar {...props} rooms={[]} />);

    expect(container.textContent).not.toContain('Delete room');
  });
});
