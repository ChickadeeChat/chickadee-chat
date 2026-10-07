// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { readSetting, writeSettings } from '../lib/settings';
import { resetTransmitting, writeTransmitting } from '../lib/transmit';
import { ControlBar } from './ControlBar';

describe('ControlBar', () => {
  beforeEach(() => {
    resetTransmitting();
    writeSettings({ inputMode: 'voice', defaultVideoAction: 'screen', reactionsEnabled: true, reactionsButtonEnabled: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const baseProps = {
    micEnabled: true,
    hasMic: true,
    onToggleMic: vi.fn(),
    onMenu: vi.fn(),
    cameraEnabled: false,
    onToggleCamera: vi.fn(),
    sharingScreen: false,
    onToggleShare: vi.fn(),
    reactionsOff: false,
    onLeave: vi.fn(),
    deafened: false,
    onToggleDeafen: vi.fn(),
    fillScreen: false,
    menuOpen: false,
  };

  it('leaves room immediately on click when not broadcasting', () => {
    const onLeave = vi.fn();
    render(<ControlBar {...baseProps} onLeave={onLeave} />);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    fireEvent.click(leaveBtn);

    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('renders Stop Share in danger state and arms Leave on first click while sharing screen', () => {
    const onLeave = vi.fn();
    render(<ControlBar {...baseProps} sharingScreen={true} onLeave={onLeave} />);

    const stopShareBtn = screen.getByRole('button', { name: 'Stop Share' });
    expect(stopShareBtn.classList.contains('ctrl-btn--danger')).toBe(true);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    expect(leaveBtn.getAttribute('title')).toBe('Leave room');
    fireEvent.click(leaveBtn);

    expect(onLeave).not.toHaveBeenCalled();
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' });
    expect(confirmBtn).toBeDefined();
    expect(confirmBtn.getAttribute('title')).toBe('Confirm leave');

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(confirmBtn);
    later.mockRestore();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('renders Stop Cam in danger state and arms Leave on first click while camera is on', () => {
    const onLeave = vi.fn();
    render(<ControlBar {...baseProps} cameraEnabled={true} onLeave={onLeave} />);

    const stopCamBtn = screen.getByRole('button', { name: 'Stop Cam' });
    expect(stopCamBtn.classList.contains('ctrl-btn--danger')).toBe(true);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    fireEvent.click(leaveBtn);

    expect(onLeave).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDefined();
  });

  it('disarms Leave back to default after the 4-second timeout', () => {
    vi.useFakeTimers();
    render(<ControlBar {...baseProps} sharingScreen={true} />);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    fireEvent.click(leaveBtn);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(4000);
    });

    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeDefined();
  });

  it('disarms Leave automatically when broadcasting stops while armed', () => {
    const { rerender } = render(<ControlBar {...baseProps} sharingScreen={true} />);

    const leaveBtn = screen.getByRole('button', { name: 'Leave' });
    fireEvent.click(leaveBtn);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDefined();

    rerender(<ControlBar {...baseProps} sharingScreen={false} />);
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeDefined();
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

  it('shows and cycles the stored input mode, and hides React when either reactions switch is off', () => {
    render(<ControlBar {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }));
    expect(readSetting('inputMode')).toBe('ptt');
    expect(screen.getByRole('button', { name: 'Push-Talk' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Share' })).toBeDefined();

    act(() => writeSettings({ defaultVideoAction: 'camera', reactionsButtonEnabled: false }));
    expect(screen.getByRole('button', { name: 'Camera' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'React' })).toBeNull();
  });
});
