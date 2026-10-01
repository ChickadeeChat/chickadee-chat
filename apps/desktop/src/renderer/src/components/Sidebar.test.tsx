// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { Room, SpaceInfo } from '@chickadee/shared';
import { writeSettings } from '../lib/settings';
import { Sidebar } from './Sidebar';

afterEach(cleanup);

beforeEach(() => {
  writeSettings({ displayName: 'Zed', accentColor: '#123456', avatarDataUrl: null, status: 'online', compactMode: false });
});

const general: Room = { id: 'general', label: 'General', icon: 'hash' } as Room;
const space: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [general] };

const props = {
  rooms: [general],
  currentRoomId: 'general',
  onSelectRoom: () => undefined,
  onCreateRoom: vi.fn(),
  onRoomSettings: vi.fn(),
  onDeleteRoom: vi.fn(),
  canManageRoom: () => false,
  canLockRoom: () => false,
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
  onLeaveRoom: vi.fn(),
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
});
