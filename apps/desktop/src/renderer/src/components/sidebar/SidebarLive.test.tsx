// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { SidebarLive } from './SidebarLive';

describe('SidebarLive', () => {
  afterEach(() => {
    cleanup();
  });

  const baseProps = {
    selfScreen: false,
    selfCamera: false,
    onStopScreen: vi.fn(),
    onStopCamera: vi.fn(),
    stageName: '',
    stageAvatarUrl: null,
    stageColor: '#ff6700',
    onWatch: vi.fn(),
  };

  it('renders nothing when nothing is live', () => {
    const { container } = render(<SidebarLive {...baseProps} />);
    expect(container.firstChild).toBeNull();
  });

  it('names each combination of our own outbound video', () => {
    const { container, rerender } = render(<SidebarLive {...baseProps} selfScreen={true} />);
    expect(container.querySelector('.live-row--self')?.textContent).toBe('Sharing screen');

    rerender(<SidebarLive {...baseProps} selfCamera={true} />);
    expect(container.querySelector('.live-row--self')?.textContent).toBe('Camera on');

    rerender(<SidebarLive {...baseProps} selfScreen={true} selfCamera={true} />);
    expect(container.querySelector('.live-row--self')?.textContent).toBe('Screen + camera');
  });

  it('offers one stop button per thing we are actually sending', () => {
    const onStopScreen = vi.fn();
    const onStopCamera = vi.fn();
    const { container, rerender } = render(
      <SidebarLive {...baseProps} selfScreen={true} onStopScreen={onStopScreen} onStopCamera={onStopCamera} />,
    );
    expect(container.querySelectorAll('.room-row__mini-btn')).toHaveLength(1);

    rerender(
      <SidebarLive
        {...baseProps}
        selfScreen={true}
        selfCamera={true}
        onStopScreen={onStopScreen}
        onStopCamera={onStopCamera}
      />,
    );
    const buttons = container.querySelectorAll<HTMLButtonElement>('.room-row__mini-btn');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].classList.contains('room-row__mini-btn--danger')).toBe(true);
    expect(buttons[1].classList.contains('room-row__mini-btn--danger')).toBe(true);

    buttons[0].click();
    buttons[1].click();
    expect(onStopScreen).toHaveBeenCalledTimes(1);
    expect(onStopCamera).toHaveBeenCalledTimes(1);
  });

  it('offers a peer holding the stage as one watch row', () => {
    const onWatch = vi.fn();
    const { container } = render(
      <SidebarLive {...baseProps} stageName="Alice" onWatch={onWatch} />,
    );
    const row = container.querySelector<HTMLButtonElement>('.live-row--watch');
    expect(row?.textContent).toContain('Alice is streaming');
    expect(container.querySelector('.live-row--self')).toBeNull();

    row?.click();
    expect(onWatch).toHaveBeenCalledTimes(1);
  });

  it('shows both rows when we share while a peer holds the stage', () => {
    const { container } = render(
      <SidebarLive {...baseProps} selfScreen={true} stageName="Alice" />,
    );
    expect(container.querySelector('.live-row--self')).not.toBeNull();
    expect(container.querySelector('.live-row--watch')).not.toBeNull();
  });
});
