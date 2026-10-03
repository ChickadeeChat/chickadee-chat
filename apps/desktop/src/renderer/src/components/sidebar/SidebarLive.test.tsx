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

  it('offers one stop card per thing we are actually sending', () => {
    const onStopScreen = vi.fn();
    const onStopCamera = vi.fn();
    const props = { ...baseProps, onStopScreen, onStopCamera };
    const labels = (): (string | null)[] =>
      [...container.querySelectorAll('.live-row--stop')].map((row) => row.textContent);

    const { container, rerender } = render(<SidebarLive {...props} selfScreen={true} />);
    expect(labels()).toEqual(['Stop sharing screen']);

    rerender(<SidebarLive {...props} selfCamera={true} />);
    expect(labels()).toEqual(['Stop sharing camera']);

    rerender(<SidebarLive {...props} selfScreen={true} selfCamera={true} />);
    expect(labels()).toEqual(['Stop sharing screen', 'Stop sharing camera']);

    const [screen, camera] = container.querySelectorAll<HTMLButtonElement>('.live-row--stop');
    screen.click();
    camera.click();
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
    expect(container.querySelector('.live-row--stop')).toBeNull();

    row?.click();
    expect(onWatch).toHaveBeenCalledTimes(1);
  });

  it('shows both rows when we share while a peer holds the stage', () => {
    const { container } = render(
      <SidebarLive {...baseProps} selfScreen={true} stageName="Alice" />,
    );
    expect(container.querySelector('.live-row--stop')).not.toBeNull();
    expect(container.querySelector('.live-row--watch')).not.toBeNull();
  });
});
