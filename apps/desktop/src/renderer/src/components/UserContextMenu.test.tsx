// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SeenPeer } from '../lib/peerBoxes';
import { closeFolderBrowser, readFolderBrowser } from '../lib/folderBrowser';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, store, writeSettings } from '../lib/settings';
import { keepWatchable, readVideoSubscriptions } from '../lib/videoSubscriptions';
import { UserContextMenu } from './UserContextMenu';

vi.mock('../lib/sfx', () => ({ playCue: vi.fn(() => true) }));

afterEach(() => {
  cleanup();
  closeFolderBrowser();
});

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  writeSettings({
    incomingFiles: 'nobody',
    sharedFolderEnabled: false,
    autoAcceptUsers: [],
    trustedFolderViewers: [],
    soundboardMutedUsers: [],
    chatTts: 'off',
    chatTtsMutedUsers: [],
    chatEnabled: true,
    peerVolumes: {},
    spaces: [],
    activeSpaceId: '',
  });
});

const base = {
  menu: { userId: 'u1', name: 'Ada', x: 10, y: 10 },
  reach: { whisperable: true, browsable: false, linkable: true },
  inRoom: false,
  onWhisper: vi.fn(),
  onSendFile: vi.fn(),
  onKickFromRoom: vi.fn(),
  onKickFromSpace: vi.fn(),
  onBan: vi.fn(),
  onToggleModMute: vi.fn(),
};

/** u1 is online in room r1. */
const online = (): void =>
  writePresence((s) => ({ ...s, spacePresence: [{ peer: { id: 'p1', userId: 'u1', status: 'online' } as SeenPeer, roomId: 'r1' }] }));
const asOwner = (): void =>
  writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: store.getUserId(), rooms: [{ id: 'r1', label: 'R1', icon: 'i' }] }], activeSpaceId: 's' });

describe('UserContextMenu file group', () => {
  it('shows both trust switches with their state, saves a flip, and stays open', () => {
    writeSettings({ incomingFiles: 'everyone', sharedFolderEnabled: true, trustedFolderViewers: [{ userId: 'u1', displayName: 'Ada' }] });
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    const sender = screen.getByRole('menuitemcheckbox', { name: 'Trusted File Sender' });
    const viewer = screen.getByRole('menuitemcheckbox', { name: 'Trusted Folder Viewer' });
    expect(sender.getAttribute('aria-checked')).toBe('false');
    expect(viewer.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sender);
    fireEvent.click(viewer);
    expect(readSetting('autoAcceptUsers')).toEqual([{ userId: 'u1', displayName: 'Ada' }]);
    expect(readSetting('trustedFolderViewers')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers neither trust switch for yourself, while nobody may send, or while not sharing', () => {
    writeSettings({ incomingFiles: 'everyone', sharedFolderEnabled: true });
    render(<UserContextMenu {...base} menu={{ ...base.menu, userId: store.getUserId() }} onClose={vi.fn()} />);
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
    cleanup();

    writeSettings({ incomingFiles: 'nobody', sharedFolderEnabled: false });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
  });

  it('sets the file group apart from the rest with a divider', () => {
    writeSettings({ incomingFiles: 'everyone' });
    online();
    const onClose = vi.fn();
    render(<UserContextMenu {...base} reach={{ ...base.reach, browsable: true }} onClose={onClose} />);
    const browse = screen.getByRole('button', { name: 'Browse shared folder' });
    const divider = screen.getByRole('button', { name: 'Send a file' }).previousElementSibling;
    expect(divider?.tagName).toBe('HR');
    expect(screen.getByRole('button', { name: 'Mute soundboard' }).nextElementSibling).toBe(divider);

    fireEvent.click(browse);
    expect(readFolderBrowser()).toEqual({ userId: 'u1', name: 'Ada' });
    expect(onClose).toHaveBeenCalled();
  });

  it('adds no divider when there is no file group', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(document.querySelector('.menu-divider')).toBeNull();
  });

  // The mini rail has no room for the USERS row's hover button, so the menu carries it.
  it('leads the file group with Send a file, and closes on it', () => {
    online();
    const onClose = vi.fn();
    const onSendFile = vi.fn();
    render(<UserContextMenu {...base} reach={{ ...base.reach, browsable: true }} onClose={onClose} onSendFile={onSendFile} />);
    const send = screen.getByRole('button', { name: 'Send a file' });
    expect(send.previousElementSibling?.tagName).toBe('HR');
    expect(send.nextElementSibling).toBe(screen.getByRole('button', { name: 'Browse shared folder' }));

    fireEvent.click(send);
    expect(onSendFile).toHaveBeenCalledWith('u1');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('UserContextMenu local soundboard mute', () => {
  it('says whether their soundboard is muted here and toggles it', () => {
    writeSettings({ soundboardMutedUsers: ['u1'] });
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute soundboard' }));
    expect(readSetting('soundboardMutedUsers')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('UserContextMenu read-aloud mute', () => {
  it('offers it only while read-aloud is on, out of a room too, and toggles it open', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Mute read-aloud' })).toBeNull();
    cleanup();

    writeSettings({ chatTts: 'mentions' });
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mute read-aloud' }));
    expect(readSetting('chatTtsMutedUsers')).toEqual(['u1']);
    const unmute = screen.getByRole('button', { name: 'Unmute read-aloud' });
    expect(unmute.classList.contains('menu-item--muted')).toBe(true);
    fireEvent.click(unmute);
    expect(readSetting('chatTtsMutedUsers')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('UserContextMenu mute rows', () => {
  const inMyRoomAsOwner = (): void => {
    online();
    asOwner();
    joinRoom('r1');
  };

  it('marks a muted row and leaves an unmuted one plain', () => {
    inMyRoomAsOwner();
    const { rerender } = render(<UserContextMenu {...base} onClose={vi.fn()} />);
    for (const name of ['Mute voice', 'Mute soundboard', 'Mute soundboard for room']) {
      expect(screen.getByRole('button', { name }).classList.contains('menu-item--muted')).toBe(false);
    }
    writeSettings({ soundboardMutedUsers: ['u1'] });
    act(() => writePresence((s) => ({ ...s, mutedSoundboards: ['u1'] })));
    act(() => writeSettings({ peerVolumes: { u1: 0 } }));
    rerender(<UserContextMenu {...base} onClose={vi.fn()} />);
    for (const name of ['Unmute voice', 'Unmute soundboard', 'Unmute soundboard for room']) {
      expect(screen.getByRole('button', { name }).classList.contains('menu-item--muted')).toBe(true);
    }
  });

  it('toggles voice mute and stays open', () => {
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mute voice' }));
    expect(readSetting('peerVolumes').u1).toBe(0);
    expect(screen.getByRole('button', { name: 'Unmute voice' })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the volume slider only for someone in the room', () => {
    const { container, rerender } = render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(container.ownerDocument.querySelector('.ctx-menu__volume')).toBeNull();
    rerender(<UserContextMenu {...base} inRoom onClose={vi.fn()} />);
    expect(container.ownerDocument.querySelector('.ctx-menu__volume')).not.toBeNull();
  });

  it('styles Kick from room as danger', () => {
    inMyRoomAsOwner();
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Kick from room' }).classList.contains('menu-item--danger')).toBe(true);
  });
});

describe('UserContextMenu watch', () => {
  afterEach(() => keepWatchable([]));
  const sharing = (screenStreamId: string | null): void =>
    writePresence((s) => ({ ...s, peers: [{ id: 'p1', userId: 'u1', cameraOn: false, screenStreamId } as SeenPeer] }));

  it('flips Watch and Stop watching for a room-mate with something to watch, and closes on it', () => {
    sharing('s1');
    const onClose = vi.fn();
    const { rerender } = render(<UserContextMenu {...base} inRoom onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(readVideoSubscriptions()).toEqual(['u1']);
    expect(onClose).toHaveBeenCalled();

    rerender(<UserContextMenu {...base} inRoom onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching' }));
    expect(readVideoSubscriptions()).toEqual([]);
  });

  it('is absent with nothing to watch, or outside the room', () => {
    sharing(null);
    render(<UserContextMenu {...base} inRoom onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
    cleanup();

    sharing('s1');
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
  });
});

describe('UserContextMenu whisper', () => {
  it('offers Whisper to <name> only while they are reachable, and closes on it', () => {
    render(<UserContextMenu {...base} reach={{ ...base.reach, whisperable: false }} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Whisper to/ })).toBeNull();
    cleanup();

    const onClose = vi.fn();
    const onWhisper = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} onWhisper={onWhisper} />);
    fireEvent.click(screen.getByRole('button', { name: 'Whisper to Ada' }));
    expect(onWhisper).toHaveBeenCalledWith('u1');
    expect(onClose).toHaveBeenCalled();
  });
});
