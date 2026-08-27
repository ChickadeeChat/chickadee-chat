// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { SidebarSelf } from './SidebarSelf';

describe('SidebarSelf', () => {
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
    selfSpeaking: false,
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

  it('renders self username correctly', () => {
    const { container } = render(<SidebarSelf {...baseProps} selfName="Alice" />);
    const nameEl = container.querySelector('.self__name');
    expect(nameEl?.textContent).toContain('Alice');
  });
});
