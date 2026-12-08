// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { readSetting, store, writeSettings } from '../lib/settings';
import { resetPresence, writePresence } from '../lib/presence';
import { resetMuted, writeMuted } from '../lib/mute';
import { resetDeafened } from '../lib/deafen';
import { resetTransmitting, writeTransmitting } from '../lib/transmit';
import { joinRoom, leaveRoom, resetCurrentRoom } from '../lib/currentRoom';
import { closeModal, readOpenModal } from '../lib/modals';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { subscribeOutbox, type OutboxMessage } from '../lib/outbox';
import { resetStageSlot } from '../lib/stageSlot';
import { ControlBar } from './ControlBar';

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

const STREAM = {} as MediaStream;

type Props = Parameters<typeof ControlBar>[0];

describe('ControlBar', () => {
  beforeEach(() => {
    capture.reset();
    resetTransmitting();
    resetMuted();
    resetDeafened();
    writeSettings({
      spaces: [{ id: 's', name: 'S', rooms: [{ id: 'general', label: 'General', icon: 'i' }] }],
      activeSpaceId: 's',
      displayName: 'Alice',
      status: 'online',
      customStatusEmoji: '',
      customStatusText: '',
      inputMode: 'voice',
      defaultVideoAction: 'screen',
      reactionsEnabled: true,
      reactionsButtonEnabled: true,
    });
    joinRoom('general');
  });

  afterEach(() => {
    cleanup();
    resetPresence();
    resetCurrentRoom();
    resetStageSlot();
    closeModal();
    vi.useRealTimers();
  });

  const voice = (over: Partial<Props['voice']> = {}): Props['voice'] => ({
    toggleMute: vi.fn(),
    toggleDeafen: vi.fn(),
    ...over,
  });
  const baseProps: Props = {
    online: true,
    voice: voice(),
    onReact: vi.fn(),
    onLeave: vi.fn(),
    fillScreen: false,
  };
  const setRoom = (id: string | null): void => act(() => void (id ? joinRoom(id) : leaveRoom()));

  // Our own tile holds the other way on, and a Layout switch can hide that tile.
  describe('the video menu spotlights our camera', () => {
    const SPOTLIGHT = 'Spotlight your camera';
    const openVideoMenu = (): void => void fireEvent.click(screen.getByTitle('Video settings'));
    beforeEach(() => writeSettings({ defaultVideoAction: 'camera' }));

    it('while it is on and off the stage, closing as it does', () => {
      const sent: OutboxMessage[] = [];
      const off = subscribeOutbox((m) => sent.push(m));
      capture.set({ camera: STREAM });
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      fireEvent.click(screen.getByText(SPOTLIGHT));
      off();
      expect(sent).toEqual([{ type: 'claim-spotlight', kind: 'camera', force: undefined }]);
      expect(screen.queryByText(SPOTLIGHT)).toBeNull();
    });

    it('never with the camera off', () => {
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      expect(screen.queryByText(SPOTLIGHT)).toBeNull();
    });

    it('never under the Screen tab', () => {
      writeSettings({ defaultVideoAction: 'screen' });
      capture.set({ camera: STREAM });
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      expect(screen.queryByText(SPOTLIGHT)).toBeNull();
    });

    it('never while it already holds the stage', () => {
      capture.set({ camera: STREAM });
      act(() => writePresence((s) => ({ ...s, selfId: 'me-sess', spotlightHolderId: 'me-sess', spotlightKind: 'camera' })));
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      expect(screen.queryByText(SPOTLIGHT)).toBeNull();
    });
  });

  describe('the bar stays live under its menus', () => {
    // Not by title: the open menu's cog shares it.
    const videoChevron = (): HTMLElement => document.querySelector<HTMLElement>('.control-bar__stage .ctrl-btn--chevron')!;
    const videoMenuOpen = (): boolean => document.querySelector('.audio-menu') !== null;

    it('a button closes the menu and still acts', () => {
      const toggleMute = vi.fn();
      render(<ControlBar {...baseProps} voice={voice({ toggleMute })} />);
      fireEvent.click(videoChevron());
      expect(videoMenuOpen()).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
      expect(toggleMute).toHaveBeenCalledTimes(1);
      expect(videoMenuOpen()).toBe(false);
    });

    it("the open menu's chevron closes it, another chevron switches to its own", () => {
      render(<ControlBar {...baseProps} />);
      fireEvent.click(videoChevron());
      fireEvent.click(videoChevron());
      expect(videoMenuOpen()).toBe(false);

      fireEvent.click(videoChevron());
      fireEvent.click(screen.getByRole('button', { name: 'Input settings' }));
      expect(videoChevron().getAttribute('aria-expanded')).toBe('false');
      expect(screen.getByRole('button', { name: 'Input settings' }).getAttribute('aria-expanded')).toBe('true');
    });

    it('the status menu closes on a bar button, and its own button toggles it', () => {
      const toggleDeafen = vi.fn();
      render(<ControlBar {...baseProps} voice={voice({ toggleDeafen })} />);
      const profile = screen.getByRole('button', { name: 'Change status' });
      const statusOpen = (): boolean => document.querySelector('.self-status-menu') !== null;
      fireEvent.click(profile);
      fireEvent.click(profile);
      expect(statusOpen()).toBe(false);

      fireEvent.click(profile);
      fireEvent.click(screen.getByRole('button', { name: 'Deafen' }));
      expect(toggleDeafen).toHaveBeenCalledTimes(1);
      expect(statusOpen()).toBe(false);
    });
  });

  describe('the video menu switches the share source', () => {
    const SWITCH = 'Switch source';
    const openVideoMenu = (): void => void fireEvent.click(screen.getByTitle('Video settings'));

    it('while sharing, opening the picker', () => {
      capture.set({ screen: STREAM });
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      fireEvent.click(screen.getByText(SWITCH));
      expect(readOpenModal()).toEqual({ kind: 'screenPicker' });
    });

    it('never when not sharing', () => {
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      expect(screen.queryByText(SWITCH)).toBeNull();
    });

    it('never under the Camera tab', () => {
      writeSettings({ defaultVideoAction: 'camera' });
      capture.set({ screen: STREAM });
      render(<ControlBar {...baseProps} />);
      openVideoMenu();
      expect(screen.queryByText(SWITCH)).toBeNull();
    });
  });

  it('leaves room immediately on click when not broadcasting', () => {
    const onLeave = vi.fn();
    render(<ControlBar {...baseProps} onLeave={onLeave} />);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    fireEvent.click(leaveBtn);

    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('renders Stop Share in live state and still leaves on one click while sharing screen', () => {
    const onLeave = vi.fn();
    capture.set({ screen: STREAM });
    render(<ControlBar {...baseProps} onLeave={onLeave} />);

    const stopShareBtn = screen.getByRole('button', { name: 'Stop Share' });
    expect(stopShareBtn.classList.contains('ctrl-btn--live')).toBe(true);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    expect(leaveBtn.getAttribute('title')).toBe('Leave room');
    fireEvent.click(leaveBtn);

    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('renders Stop Cam in live state and still leaves on one click while camera is on', () => {
    const onLeave = vi.fn();
    writeSettings({ defaultVideoAction: 'camera' });
    capture.set({ camera: STREAM });
    render(<ControlBar {...baseProps} onLeave={onLeave} />);

    const stopCamBtn = screen.getByRole('button', { name: 'Stop Cam' });
    expect(stopCamBtn.classList.contains('ctrl-btn--live')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));

    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('pulses the input-mode button while we transmit', () => {
    render(<ControlBar {...baseProps} />);
    const transmit = (on: boolean): void => act(() => writeTransmitting(on));
    const pulsing = (): boolean =>
      screen.getByRole('button', { name: 'Voice' }).querySelector('.ctrl-btn__icon--speaking') !== null;
    expect(pulsing()).toBe(false);

    transmit(true);
    expect(pulsing()).toBe(true);
    transmit(false);
    expect(pulsing()).toBe(false);
  });

  it('shows the Space Owner crown only for the owner, and silver while we moderate', () => {
    const { container } = render(<ControlBar {...baseProps} />);
    expect(container.querySelector('.role-star')).toBeNull();

    act(() => writeSettings({ spaces: [{ id: 's', name: 'S', ownerId: store.getUserId(), rooms: [] }], activeSpaceId: 's' }));
    const star = container.querySelector('.role-star');
    expect(star?.classList.contains('role-star--owner')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Space Owner');

    act(() => writeSettings({ spaces: [], activeSpaceId: null }));
    act(() => writePresence((s) => ({ ...s, selfId: 'me-sess', moderatorId: 'me-sess' })));
    const silver = container.querySelector('.role-star');
    expect(silver?.classList.contains('role-star--mod')).toBe(true);
    expect(silver?.getAttribute('title')).toBe('Room Moderator');
  });

  it('shows the stored name and custom status in the profile', () => {
    writeSettings({ customStatusText: 'ranked' });
    const { container } = render(<ControlBar {...baseProps} />);
    expect(container.querySelector('.control-bar__name-text')?.textContent).toBe('Alice');
    expect(container.querySelector('.control-bar__status')?.textContent).toBe('ranked');
  });

  it('opens the status menu from the name, focuses the field from the status line, and edits the profile', () => {
    writeSettings({ customStatusText: 'ranked' });
    const { container } = render(<ControlBar {...baseProps} />);

    fireEvent.click(container.querySelector('.control-bar__name-text')!);
    expect(screen.getByRole('textbox', { name: 'Custom status' })).not.toBe(document.activeElement);
    fireEvent.click(container.querySelector('.control-bar__name-text')!);
    expect(screen.queryByRole('textbox', { name: 'Custom status' })).toBeNull();

    fireEvent.click(container.querySelector('.control-bar__status-text')!);
    expect(screen.getByRole('textbox', { name: 'Custom status' })).toBe(document.activeElement);

    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'profile' });
    expect(screen.queryByRole('textbox', { name: 'Custom status' })).toBeNull();
  });
  it('toggles mic and deafen, opens the audio menus from the chevrons and right-click', () => {
    const onToggleMic = vi.fn();
    const onToggleDeafen = vi.fn();
    render(
      <ControlBar
        {...baseProps}
        voice={voice({ toggleMute: onToggleMic, toggleDeafen: onToggleDeafen })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(onToggleMic).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }));
    expect(onToggleDeafen).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Input settings' }));
    expect(screen.getByText('Input device')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Output settings' }));
    expect(screen.getByText('Output device')).not.toBeNull();
    expect(screen.queryByText('Input device')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Output settings' }));
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Deafen' }));
    expect(screen.getByText('Output device')).not.toBeNull();
  });

  it('keeps the mute button live before a room join, where there is no mic stream', () => {
    setRoom(null);
    capture.set({ micFailed: true });
    render(<ControlBar {...baseProps} />);
    expect((screen.getByRole('button', { name: 'Mute' }) as HTMLButtonElement).disabled).toBe(false);

    setRoom('general');
    expect((screen.getByRole('button', { name: 'Mute' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows input mode, the stage group and Leave only in a room, and no stage group in the compact dock', () => {
    setRoom(null);
    const { container } = render(<ControlBar {...baseProps} />);
    expect(container.querySelector('.control-bar__stage')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Voice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Leave' })).toBeNull();
    expect(container.querySelector('.control-bar__audio')).not.toBeNull();

    setRoom('general');
    expect(container.querySelector('.control-bar__stage')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeDefined();

    act(() => writeSettings({ compactMode: true }));
    expect(container.querySelector('.control-bar__stage')).toBeNull();
    expect(screen.getByRole('button', { name: 'Voice' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeDefined();
    act(() => writeSettings({ compactMode: false }));
  });

  it('flags the open menu on its chevron and styles an off mic as muted', () => {
    render(<ControlBar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Input settings' }));
    expect(screen.getByRole('button', { name: 'Input settings' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Output settings' }).getAttribute('aria-expanded')).toBe('false');

    act(() => writeMuted(true));
    expect(screen.getByRole('button', { name: 'Unmute' }).classList.contains('ctrl-btn--muted')).toBe(true);
  });

  it('closes the video menu when compact mode hides its button', () => {
    render(<ControlBar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Video settings' }));
    expect(screen.getByText('Max resolution')).not.toBeNull();

    act(() => writeSettings({ compactMode: true }));
    expect(screen.queryByText('Max resolution')).toBeNull();
    act(() => writeSettings({ compactMode: false }));
    expect(screen.queryByText('Max resolution')).toBeNull();
  });

  it('shows the menu tab a dot while its source runs unpicked, and the bar its stop beside the tab source', () => {
    capture.set({ camera: STREAM });
    const { container } = render(<ControlBar {...baseProps} />);
    const labels = (): (string | null)[] =>
      [...container.querySelectorAll('.control-bar__stage .ctrl-group > .ctrl-btn')].map((b) => b.getAttribute('aria-label'));
    expect(labels()).toEqual(['Share', 'Stop Cam']);
    fireEvent.click(screen.getByRole('button', { name: 'Video settings' }));
    expect(screen.getByText('Camera').querySelector('.live-dot')).not.toBeNull();
    fireEvent.click(screen.getByText('Camera'));
    expect(labels()).toEqual(['Stop Cam']);
    const stopCam = screen.getByRole('button', { name: 'Stop Cam' });
    expect(stopCam.classList.contains('ctrl-btn--live')).toBe(true);
    expect(container.querySelector('.live-dot')).toBeNull();

    fireEvent.click(stopCam);
    expect(capture.toggleCamera).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toBeNull();
  });

  it('splits Share | Camera while both run, each half stopping its own source', () => {
    capture.set({ camera: STREAM, screen: STREAM });
    const { container } = render(<ControlBar {...baseProps} />);
    const halves = [...container.querySelectorAll('.control-bar__stage .ctrl-group > .ctrl-btn')];
    expect(halves.map((b) => b.getAttribute('aria-label'))).toEqual(['Stop Share', 'Stop Cam']);
    expect(halves.every((b) => b.classList.contains('ctrl-btn--live'))).toBe(true);

    fireEvent.click(halves[0]);
    expect(capture.stopScreenShare).toHaveBeenCalledTimes(1);
    fireEvent.click(halves[1]);
    expect(capture.toggleCamera).toHaveBeenCalledTimes(1);
  });

  it('under the Camera tab with a share live, shows Stop Share beside Camera, which starts the camera', () => {
    writeSettings({ defaultVideoAction: 'camera' });
    capture.set({ screen: STREAM });
    const { container } = render(<ControlBar {...baseProps} />);
    const halves = [...container.querySelectorAll('.control-bar__stage .ctrl-group > .ctrl-btn')];
    expect(halves.map((b) => b.getAttribute('aria-label'))).toEqual(['Stop Share', 'Camera']);
    expect(halves[0].classList.contains('ctrl-btn--live')).toBe(true);
    expect(halves[1].classList.contains('ctrl-btn--default')).toBe(true);

    fireEvent.click(halves[1]);
    expect(capture.toggleCamera).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toBeNull();
  });

  it('opens the screen picker from the share button, and stops an active share instead', () => {
    render(<ControlBar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(readOpenModal()).toEqual({ kind: 'screenPicker' });

    closeModal();
    act(() => capture.set({ screen: STREAM }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop Share' }));
    expect(capture.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(readOpenModal()).toBeNull();
  });

  it('shows and cycles the stored input mode, and hides React when either reactions switch is off', () => {
    render(<ControlBar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }));
    expect(readSetting('inputMode')).toBe('ptt');
    expect(screen.getByRole('button', { name: 'Push-to-Talk' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Share' })).toBeDefined();

    act(() => writeSettings({ defaultVideoAction: 'camera', reactionsButtonEnabled: false }));
    expect(screen.getByRole('button', { name: 'Camera' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'React' })).toBeNull();
  });
});
