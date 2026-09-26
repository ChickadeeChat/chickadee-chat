// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { resetTransmitting, writeTransmitting } from '../../lib/transmit';
import { SidebarSelf } from './SidebarSelf';

describe('SidebarSelf', () => {
  beforeEach(() => {
    resetTransmitting();
  });

  afterEach(() => {
    cleanup();
  });

  const baseProps = {
    selfName: 'Alice',
    selfInitial: 'A',
    selfColor: '#ff6700',
    online: true,
    selfStatus: 'online' as const,
    onChangeStatus: vi.fn(),
    customStatus: null,
    customStatusExpiresAt: null,
    recentStatuses: [],
    onRemoveRecentStatus: vi.fn(),
    onApplyCustomStatus: vi.fn(),
    onOpenSettings: vi.fn(),
    compact: false,
    micEnabled: true,
    hasMic: true,
    onToggleMic: vi.fn(),
    deafened: false,
    onToggleDeafen: vi.fn(),
    inputMode: 'voice' as const,
    onCycleInputMode: vi.fn(),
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

    rerender(<SidebarSelf {...baseProps} inRoom={true} compact={true} />);
    expect(container.querySelector('.self__mini-grid')).not.toBeNull();
  });

  it('keeps the mute button live before a room join, where there is no mic stream', () => {
    const { container } = render(<SidebarSelf {...baseProps} hasMic={false} />);
    expect(container.querySelector<HTMLButtonElement>('.self__mini-btn')?.disabled).toBe(false);
  });

  it('renders self username correctly inside self__name-text', () => {
    const { container } = render(<SidebarSelf {...baseProps} selfName="Alice" />);
    const textEl = container.querySelector('.self__name .self__name-text');
    expect(textEl?.textContent).toBe('Alice');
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
