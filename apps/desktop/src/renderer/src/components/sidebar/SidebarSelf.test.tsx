// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { resetTransmitting, writeTransmitting } from '../../lib/transmit';
import { SidebarSelf } from './SidebarSelf';

describe('SidebarSelf', () => {
  beforeEach(() => {
    resetTransmitting();
    writeSettings({ displayName: 'Alice', compactMode: false, inputMode: 'voice', status: 'online', customStatusEmoji: '', customStatusText: '' });
  });

  afterEach(() => {
    cleanup();
  });

  const baseProps = {
    online: true,
    onOpenSettings: vi.fn(),
    micEnabled: true,
    hasMic: true,
    onToggleMic: vi.fn(),
    deafened: false,
    onToggleDeafen: vi.fn(),
    inRoom: false,
    onLeaveRoom: vi.fn(),
  };

  it('renders Space Owner gold crown when isOwner is true', () => {
    const { container } = render(<SidebarSelf {...baseProps} isOwner={true} />);
    const star = container.querySelector('.role-star');
    expect(star).not.toBeNull();
    expect(star?.classList.contains('role-star--owner')).toBe(true);
    expect(star?.getAttribute('title')).toBe('Space Owner');
  });

  it('does not render crown when isOwner is false or omitted', () => {
    const { container, rerender } = render(<SidebarSelf {...baseProps} isOwner={false} />);
    expect(container.querySelector('.role-star')).toBeNull();

    rerender(<SidebarSelf {...baseProps} />);
    expect(container.querySelector('.role-star')).toBeNull();
  });

  it('swaps the control grid for the settings cog once the Control Bar takes over', () => {
    const { container, rerender } = render(<SidebarSelf {...baseProps} />);
    expect(container.querySelector('.self__mini-grid')).not.toBeNull();
    expect(container.querySelector('.self__settings')).toBeNull();

    rerender(<SidebarSelf {...baseProps} inRoom={true} />);
    expect(container.querySelector('.self__mini-grid')).toBeNull();
    expect(container.querySelector('.self__settings')).not.toBeNull();

    act(() => writeSettings({ compactMode: true }));
    expect(container.querySelector('.self__mini-grid')).not.toBeNull();
  });

  it('keeps the mute button live before a room join, where there is no mic stream', () => {
    const { container } = render(<SidebarSelf {...baseProps} hasMic={false} />);
    expect(container.querySelector<HTMLButtonElement>('.self__mini-btn')?.disabled).toBe(false);
  });

  it('renders self username correctly inside self__name-text', () => {
    const { container } = render(<SidebarSelf {...baseProps} />);
    const textEl = container.querySelector('.self__name .self__name-text');
    expect(textEl?.textContent).toBe('Alice');
  });

  it('shows the stored custom status and cycles the stored input mode', () => {
    writeSettings({ customStatusEmoji: '', customStatusText: 'ranked' });
    const { container } = render(<SidebarSelf {...baseProps} />);
    expect(container.querySelector('.self__status')?.textContent).toBe('ranked');

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Cycle input mode"]')!.click());
    expect(readSetting('inputMode')).toBe('ptt');
  });

  it('pulses the input-mode button while we transmit', () => {
    const { container } = render(<SidebarSelf {...baseProps} />);
    const transmit = (on: boolean): void => act(() => writeTransmitting(on));
    const pulsing = (): boolean =>
      container.querySelector('[aria-label="Cycle input mode"]')?.classList.contains('self__mini-btn--speaking') ?? false;
    expect(pulsing()).toBe(false);

    transmit(true);
    expect(pulsing()).toBe(true);
    transmit(false);
    expect(pulsing()).toBe(false);
  });
});
