// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PersistedSettings, SpaceInfo } from '@chickadee/shared';

const SPACE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [{ id: 'general', label: 'General', icon: 'hash' }] };

let stop = (): void => {};

afterEach(() => {
  cleanup();
  stop();
  vi.unstubAllGlobals();
});

async function mount(initial: Partial<PersistedSettings>) {
  window.chickadee = {
    settings: { userId: 'me', spaces: [SPACE], activeSpaceId: SPACE.id, chatVisible: true, ...initial },
    saveSettings: vi.fn(),
  } as unknown as typeof window.chickadee;
  vi.stubGlobal('innerWidth', 1600);
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.resetModules();
  const { joinRoom } = await import('../lib/currentRoom');
  const layout = await import('../lib/panelLayout');
  const { SidePanel } = await import('./SidePanel');
  joinRoom('general');
  stop = layout.startPanelLayout();
  const view = render(<SidePanel panel="chat" className="chat-panel">content</SidePanel>);
  return { layout, divider: view.getByRole('separator') };
}

function drag(divider: HTMLElement, fromX: number, toX: number): void {
  act(() => {
    divider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, screenX: fromX }));
    divider.dispatchEvent(new MouseEvent('pointermove', { screenX: toX }));
  });
}

// The divider faces the room, so the panel grows with a drag toward the room.
it('grows a right-docked panel with a leftward drag of the divider on its left edge', async () => {
  const { layout, divider } = await mount({ chatPosition: 'right' });
  expect(divider.className).toContain('side-panel__divider--left');

  drag(divider, 500, 460);

  expect(layout.readPanelLayout().frames.chat.width).toBe(320);
});

it('grows a left-docked panel with a rightward drag of the divider on its right edge', async () => {
  const { layout, divider } = await mount({ chatPosition: 'left' });
  expect(divider.className).toContain('side-panel__divider--right');

  drag(divider, 500, 540);

  expect(layout.readPanelLayout().frames.chat.width).toBe(320);
});
