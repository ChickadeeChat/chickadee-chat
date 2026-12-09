// @vitest-environment jsdom
import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SeenPeer } from '../lib/peerBoxes';
import { closeFolderBrowser, readFolderBrowser } from '../lib/folderBrowser';
import { joinRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, store, writeSettings } from '../lib/settings';
import { keepWatchable, readVideoSubscriptions } from '../lib/videoSubscriptions';
import { emit } from '../lib/outbox';
import { playCue } from '../lib/sfx';
import { writeBan } from '../lib/spaceLedger';
import { closeUserMenu, openUserMenu, readUserMenu, resetUserMenu } from '../lib/userMenu';
import { writeLinkQuality } from '../lib/linkQuality';
import { resetRemoteMedia, setRemoteMedia, type RemoteMedia } from '../lib/remoteMedia';
import { UserContextMenu, UserMenuHost } from './UserContextMenu';

vi.mock('../lib/sfx', () => ({ playCue: vi.fn(() => true) }));
vi.mock('../lib/outbox', () => ({ emit: vi.fn() }));
vi.mock('../lib/spaceLedger', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/spaceLedger')>()), writeBan: vi.fn() }));

const reached = vi.hoisted(() => ({ reach: { whisperable: true, browsable: false, linkable: true } }));
vi.mock('../lib/personReach', () => ({ usePersonReach: () => reached.reach, useKeyGate: () => undefined }));

afterEach(() => {
  cleanup();
  closeFolderBrowser();
  resetUserMenu();
  vi.clearAllMocks();
});

beforeEach(() => {
  reached.reach = { whisperable: true, browsable: false, linkable: true };
  resetPresence();
  resetCurrentRoom();
  writeSettings({
    incomingFiles: 'nobody',
    sharedFolderEnabled: false,
    autoAcceptUsers: [],
    trustedFolderViewers: [],
    soundboardMutedUsers: [],
    soundboardEnabled: true,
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
  onWhisper: vi.fn(),
  onSendFile: vi.fn(),
};

/** u1 is online in room r1. */
const online = (): void =>
  writePresence((s) => ({ ...s, spacePresence: [{ peer: { id: 'p1', userId: 'u1', status: 'online' } as SeenPeer, roomId: 'r1' }] }));
const asOwner = (): void =>
  writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: store.getUserId(), rooms: [{ id: 'r1', label: 'R1', icon: 'i' }] }], activeSpaceId: 's' });

/** Rows of a folded group are not in the DOM until its trigger is clicked. */
const openGroup = (name: string): HTMLElement => {
  const trigger = screen.getByRole('button', { name });
  fireEvent.click(trigger);
  return trigger;
};

describe('UserContextMenu file group', () => {
  it('shows both trust switches with their state, saves a flip, and stays open', () => {
    writeSettings({ incomingFiles: 'everyone', sharedFolderEnabled: true, trustedFolderViewers: [{ userId: 'u1', displayName: 'Ada' }] });
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    openGroup('File sharing');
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

  it('opens the shared folder browser from the flyout and closes', () => {
    writeSettings({ incomingFiles: 'everyone' });
    online();
    const onClose = vi.fn();
    reached.reach = { ...reached.reach, browsable: true };
    render(<UserContextMenu {...base} onClose={onClose} />);
    openGroup('File sharing');
    fireEvent.click(screen.getByRole('button', { name: 'Browse shared folder' }));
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
    reached.reach = { ...reached.reach, browsable: true };
    render(<UserContextMenu {...base} onClose={onClose} onSendFile={onSendFile} />);
    openGroup('File sharing');
    const send = screen.getByRole('button', { name: 'Send a file' });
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
    openGroup('Mute');
    fireEvent.click(screen.getByRole('button', { name: 'Unmute soundboard' }));
    expect(readSetting('soundboardMutedUsers')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves the menu while the soundboard is off, and a stored mute no longer marks the Mute row', () => {
    writeSettings({ soundboardMutedUsers: ['u1'], soundboardEnabled: false });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    const mute = openGroup('Mute');
    expect(screen.queryByRole('button', { name: 'Unmute soundboard' })).toBeNull();
    expect(mute.classList.contains('menu-item--muted')).toBe(false);
    expect(readSetting('soundboardMutedUsers')).toEqual(['u1']);
  });
});

describe('UserContextMenu read-aloud mute', () => {
  it('leaves the menu with chat off, whatever the mode, and a stored mute no longer marks the Mute row', () => {
    writeSettings({ chatEnabled: false, chatTts: 'all', chatTtsMutedUsers: ['u1'] });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    const mute = openGroup('Mute');
    expect(screen.queryByRole('button', { name: 'Unmute read-aloud' })).toBeNull();
    expect(mute.classList.contains('menu-item--muted')).toBe(false);
  });

  it('offers it only while read-aloud is on, out of a room too, and toggles it open', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    openGroup('Mute');
    expect(screen.queryByRole('button', { name: 'Mute read-aloud' })).toBeNull();
    cleanup();

    writeSettings({ chatTts: 'mentions' });
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    openGroup('Mute');
    fireEvent.click(screen.getByRole('button', { name: 'Mute read-aloud' }));
    expect(readSetting('chatTtsMutedUsers')).toEqual(['u1']);
    const unmute = screen.getByRole('button', { name: 'Unmute read-aloud' });
    expect(unmute.classList.contains('menu-item--muted')).toBe(true);
    fireEvent.click(unmute);
    expect(readSetting('chatTtsMutedUsers')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});

const inMyRoomAsOwner = (): void => {
  online();
  asOwner();
  joinRoom('r1');
};

describe('UserContextMenu mute rows', () => {
  it('marks a muted row and leaves an unmuted one plain', () => {
    inMyRoomAsOwner();
    const { rerender } = render(<UserContextMenu {...base} onClose={vi.fn()} />);
    openGroup('Mute');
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
    openGroup('Mute');
    fireEvent.click(screen.getByRole('button', { name: 'Mute voice' }));
    expect(readSetting('peerVolumes').u1).toBe(0);
    expect(screen.getByRole('button', { name: 'Unmute voice' })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the volume slider only for someone in the room', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(document.querySelector('.ctx-menu__volume')).toBeNull();
    cleanup();
    inMyRoomAsOwner();
    writePresence((s) => ({ ...s, peers: [{ id: 'p1', userId: 'u1' } as SeenPeer] }));
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(document.querySelector('.ctx-menu__volume')).not.toBeNull();
  });

  it("keeps the link's ping and loss on the signal glyph, and spells them out only while the link is weak", () => {
    inMyRoomAsOwner();
    writePresence((s) => ({ ...s, peers: [{ id: 'p1', userId: 'u1' } as SeenPeer] }));
    writeLinkQuality({ p1: { rttMs: 42, loss: 0.004 } });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(document.querySelector('.ctx-menu__signal')?.getAttribute('title')).toBe('Ping 42 ms · Loss 0.4%');
    expect(document.querySelector('.ctx-menu__link')).toBeNull();
    act(() => setRemoteMedia((m) => ({ ...m, p1: { connectionState: 'connected', health: 'ok', weak: true } as RemoteMedia })));
    expect(document.querySelector('.ctx-menu__signal--weak')).not.toBeNull();
    expect(document.querySelector('.ctx-menu__link')?.textContent).toBe('Ping 42 ms · Loss 0.4%');
    act(() => writeLinkQuality({}));
    expect(document.querySelector('.ctx-menu__signal')).toBeNull();
    expect(document.querySelector('.ctx-menu__link')).toBeNull();
    resetRemoteMedia();
  });

  it('keeps Kick/Ban away from a plain member and styles it danger for an owner', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Kick/Ban' })).toBeNull();
    cleanup();

    inMyRoomAsOwner();
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(openGroup('Kick/Ban').classList.contains('menu-item--danger')).toBe(true);
    expect(screen.getByRole('button', { name: 'Kick from room' }).classList.contains('menu-item--danger')).toBe(true);
  });

  // Its target loses the Space record and needs a new invite code; a room kick is undone by walking back in.
  it('asks before a kick from the Space, and not before a kick from the room', () => {
    vi.useFakeTimers();
    try {
      inMyRoomAsOwner();
      render(<UserContextMenu {...base} onClose={vi.fn()} />);
      openGroup('Kick/Ban');

      fireEvent.click(screen.getByRole('button', { name: 'Kick from Space' }));
      expect(emit).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(500));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm kick?' }));
      expect(emit).toHaveBeenCalledWith({ type: 'kick-user', userId: 'u1', scope: 'space' });

      openGroup('Kick/Ban');
      fireEvent.click(screen.getByRole('button', { name: 'Kick from room' }));
      expect(emit).toHaveBeenCalledWith({ type: 'kick-user', userId: 'u1', scope: 'room' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks the Mute trigger when something is muted, but not for a read-aloud mute while read-aloud is off', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Mute' }).classList.contains('menu-item--muted')).toBe(false);
    cleanup();

    writeSettings({ chatTtsMutedUsers: ['u1'] });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Mute' }).classList.contains('menu-item--muted')).toBe(false);
    cleanup();

    writeSettings({ soundboardMutedUsers: ['u1'] });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Mute' }).classList.contains('menu-item--muted')).toBe(true);
  });
});

describe('UserContextMenu flyouts', () => {
  const key = (el: Element, k: string): void => {
    fireEvent.keyDown(el, { key: k });
  };

  it('opens on ArrowRight with the first item focused, and ArrowLeft closes and refocuses the trigger', () => {
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Mute' });
    key(trigger, 'ArrowRight');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mute voice' }));
    key(document.activeElement as Element, 'ArrowLeft');
    expect(screen.queryByRole('button', { name: 'Mute voice' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes only the flyout on Escape', () => {
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    key(screen.getByRole('button', { name: 'Mute' }), 'ArrowRight');
    key(document.activeElement as Element, 'Escape');
    expect(screen.queryByRole('button', { name: 'Mute voice' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps an open flyout out of the root ArrowDown loop', () => {
    writeSettings({ incomingFiles: 'everyone' });
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    openGroup('Mute');
    const menu = document.querySelector('.ctx-menu') as HTMLElement;
    key(menu, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Whisper to/ }));
    key(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mute' }));
    key(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'File sharing' }));
    key(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Whisper to/ }));
  });

  describe('on hover', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      writeSettings({ incomingFiles: 'everyone' });
      render(<UserContextMenu {...base} onClose={vi.fn()} />);
      fireEvent.mouseEnter(trigger('Mute').parentElement as HTMLElement);
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    const trigger = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name });
    const muteOpen = (): boolean => screen.queryByRole('button', { name: 'Mute voice' }) !== null;
    const fileOpen = (): boolean => screen.queryByRole('menuitemcheckbox', { name: 'Trusted File Sender' }) !== null;
    /** The open flyout, to the right of a pointer moving from (100, 10). */
    const placeFlyout = (): void => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 200, right: 400, top: 0, bottom: 200 } as DOMRect);
    };

    it('opens at once, with no timer', () => {
      expect(muteOpen()).toBe(true);
    });

    it('switches at once on a move to another row, one flyout at a time', () => {
      fireEvent.mouseMove(trigger('File sharing'));
      expect(muteOpen()).toBe(false);
      expect(fileOpen()).toBe(true);
    });

    it('closes at once on a move to a plain row', () => {
      fireEvent.mouseMove(trigger(/^Whisper to/));
      expect(muteOpen()).toBe(false);
    });

    it('stays open when the pointer leaves the menu', () => {
      fireEvent.mouseLeave(document.querySelector('.ctx-menu') as HTMLElement);
      act(() => void vi.advanceTimersByTime(1000));
      expect(muteOpen()).toBe(true);
    });

    it('holds across a sibling row while headed for the flyout, and reaching it cancels the switch', () => {
      placeFlyout();
      fireEvent.mouseMove(trigger('Mute'), { clientX: 100, clientY: 10 });
      fireEvent.mouseMove(trigger('File sharing'), { clientX: 150, clientY: 40 });
      act(() => void vi.advanceTimersByTime(79));
      expect(muteOpen()).toBe(true);
      fireEvent.mouseMove(trigger('Mute voice'));
      act(() => void vi.advanceTimersByTime(1000));
      expect(muteOpen()).toBe(true);
    });

    it('lets the row take over once the pointer rests on it', () => {
      placeFlyout();
      fireEvent.mouseMove(trigger('Mute'), { clientX: 100, clientY: 10 });
      fireEvent.mouseMove(trigger('File sharing'), { clientX: 150, clientY: 40 });
      act(() => void vi.advanceTimersByTime(80));
      expect(muteOpen()).toBe(false);
      expect(fileOpen()).toBe(true);
    });
  });
});

describe('UserContextMenu watch', () => {
  afterEach(() => keepWatchable([]));
  const sharing = (screenStreamId: string | null): void =>
    writePresence((s) => ({ ...s, peers: [{ id: 'p1', userId: 'u1', cameraOn: false, screenStreamId } as SeenPeer] }));

  it('flips Watch and Stop watching for a room-mate with something to watch, and closes on it', () => {
    sharing('s1');
    inMyRoomAsOwner();
    const onClose = vi.fn();
    const { rerender } = render(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(readVideoSubscriptions()).toEqual(['u1']);
    expect(onClose).toHaveBeenCalled();

    rerender(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching' }));
    expect(readVideoSubscriptions()).toEqual([]);
  });

  it('offers Pop out stage on the stage holder alone, watching them first, and closes on it', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    sharing('s1');
    inMyRoomAsOwner();
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    expect(screen.queryByRole('button', { name: 'Pop out stage' })).toBeNull();
    cleanup();

    writePresence((s) => ({ ...s, spotlightHolderId: 'p1' }));
    render(<UserContextMenu {...base} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pop out stage' }));
    expect(readVideoSubscriptions()).toEqual(['u1']);
    expect(open).toHaveBeenCalledWith('about:blank', STAGE_WINDOW_NAME);
    expect(onClose).toHaveBeenCalled();
    open.mockRestore();
  });

  it('is absent with nothing to watch, or outside the room', () => {
    sharing(null);
    inMyRoomAsOwner();
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
    cleanup();

    resetCurrentRoom();
    sharing('s1');
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Watch' })).toBeNull();
  });
});

describe('UserContextMenu whisper', () => {
  it('offers Whisper to <name> only while they are reachable, and closes on it', () => {
    reached.reach = { ...reached.reach, whisperable: false };
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^Whisper to/ })).toBeNull();
    cleanup();

    reached.reach = { ...reached.reach, whisperable: true };
    const onClose = vi.fn();
    const onWhisper = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} onWhisper={onWhisper} />);
    fireEvent.click(screen.getByRole('button', { name: 'Whisper to Ada' }));
    expect(onWhisper).toHaveBeenCalledWith('u1');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('UserContextMenu commands', () => {
  it('emits the room kick and closes', () => {
    inMyRoomAsOwner();
    const onClose = vi.fn();
    render(<UserContextMenu {...base} onClose={onClose} />);
    openGroup('Kick/Ban');
    fireEvent.click(screen.getByRole('button', { name: 'Kick from room' }));
    expect(emit).toHaveBeenCalledWith({ type: 'kick-user', userId: 'u1', scope: 'room' });
    expect(onClose).toHaveBeenCalled();
  });

  it('flips the room soundboard mute and plays its cue', () => {
    inMyRoomAsOwner();
    render(<UserContextMenu {...base} onClose={vi.fn()} />);
    openGroup('Mute');
    fireEvent.click(screen.getByRole('button', { name: 'Mute soundboard for room' }));
    expect(emit).toHaveBeenCalledWith({ type: 'set-soundboard-mute', userId: 'u1', muted: true });
    expect(playCue).toHaveBeenCalledWith('mute-other');
  });

  it('bans only after its confirm', () => {
    vi.useFakeTimers();
    try {
      inMyRoomAsOwner();
      const onClose = vi.fn();
      render(<UserContextMenu {...base} onClose={onClose} />);
      openGroup('Kick/Ban');
      fireEvent.click(screen.getByRole('button', { name: 'Ban from Space' }));
      expect(writeBan).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(500));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm ban?' }));
      expect(writeBan).toHaveBeenCalledWith('u1');
      expect(onClose).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UserMenuHost', () => {
  it('renders nothing until opened, and closes through the store', () => {
    writePresence((s) => ({ ...s, status: 'connected' }));
    render(<UserMenuHost onWhisper={vi.fn()} onSendFile={vi.fn()} />);
    expect(document.querySelector('.ctx-menu')).toBeNull();
    act(() => openUserMenu('u1', 'Ada', 10, 10));
    expect(document.querySelector('.ctx-menu')).not.toBeNull();
    act(() => closeUserMenu());
    expect(document.querySelector('.ctx-menu')).toBeNull();
    expect(readUserMenu()).toBeNull();
  });
});
