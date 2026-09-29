// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UserContextMenu } from './UserContextMenu';

afterEach(cleanup);

const base = {
  menu: { userId: 'u1', name: 'Ada', x: 10, y: 10 },
  showKickRoom: false,
  showKickSpace: false,
  showBan: false,
  showLocalMute: true,
  locallyMuted: false,
  voiceMuted: false,
  trustedSender: false,
  trustedViewer: true,
  showModMute: false,
  modMuted: false,
  onKickFromRoom: vi.fn(),
  onKickFromSpace: vi.fn(),
  onBan: vi.fn(),
  onToggleLocalMute: vi.fn(),
  onToggleVoiceMute: vi.fn(),
  onToggleModMute: vi.fn(),
};

describe('UserContextMenu file group', () => {
  it('shows both trust switches with their state, and stays open when one flips', () => {
    const onClose = vi.fn();
    const onToggleTrustedSender = vi.fn();
    const onToggleTrustedViewer = vi.fn();
    render(
      <UserContextMenu
        {...base}
        onClose={onClose}
        onToggleTrustedSender={onToggleTrustedSender}
        onToggleTrustedViewer={onToggleTrustedViewer}
      />,
    );
    const sender = screen.getByRole('menuitemcheckbox', { name: 'Trusted File Sender' });
    const viewer = screen.getByRole('menuitemcheckbox', { name: 'Trusted Folder Viewer' });
    expect(sender.getAttribute('aria-checked')).toBe('false');
    expect(viewer.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sender);
    fireEvent.click(viewer);
    expect(onToggleTrustedSender).toHaveBeenCalledWith('u1', 'Ada');
    expect(onToggleTrustedViewer).toHaveBeenCalledWith('u1', 'Ada');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sets the file group apart from the rest with a divider', () => {
    const onClose = vi.fn();
    const onBrowseFolder = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} onBrowseFolder={onBrowseFolder} onToggleTrustedSender={vi.fn()} />);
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
