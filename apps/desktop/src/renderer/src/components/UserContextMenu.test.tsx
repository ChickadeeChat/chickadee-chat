// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, store, writeSettings } from '../lib/settings';
import { UserContextMenu } from './UserContextMenu';

afterEach(cleanup);

beforeEach(() => {
  writeSettings({
    incomingFiles: 'nobody',
    sharedFolderEnabled: false,
    autoAcceptUsers: [],
    trustedFolderViewers: [],
    soundboardMutedUsers: [],
  });
});

const base = {
  menu: { userId: 'u1', name: 'Ada', x: 10, y: 10 },
  showKickRoom: false,
  showKickSpace: false,
  showBan: false,
  showLocalMute: true,
  voiceMuted: false,
  showModMute: false,
  modMuted: false,
  onKickFromRoom: vi.fn(),
  onKickFromSpace: vi.fn(),
  onBan: vi.fn(),
  onToggleVoiceMute: vi.fn(),
  onToggleModMute: vi.fn(),
};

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
    const onClose = vi.fn();
    const onBrowseFolder = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} onBrowseFolder={onBrowseFolder} />);
    const browse = screen.getByRole('button', { name: 'Browse shared folder' });
    const divider = browse.previousElementSibling;
    expect(divider?.tagName).toBe('HR');
    expect(screen.getByRole('button', { name: 'Mute soundboard' }).nextElementSibling).toBe(divider);

    fireEvent.click(browse);
    expect(onBrowseFolder).toHaveBeenCalledWith('u1', 'Ada');
    expect(onClose).toHaveBeenCalled();
  });

  it('adds no divider when there is no file group', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(document.querySelector('.ctx-menu__divider')).toBeNull();
  });

  // The mini rail has no room for the USERS row's hover button, so the menu carries it.
  it('leads the file group with Send a file, and closes on it', () => {
    const onClose = vi.fn();
    const onSendFile = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} onSendFile={onSendFile} onBrowseFolder={vi.fn()} />);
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
    expect(onClose).toHaveBeenCalled();
  });
});
