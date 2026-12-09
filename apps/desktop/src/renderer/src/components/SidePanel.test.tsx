// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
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
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  vi.stubGlobal('innerWidth', 1600);
  // jsdom has no pointer capture.
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.resetModules();
  const { joinRoom } = await import('../lib/currentRoom');
  const layout = await import('../lib/panelLayout');
  const settings = await import('../lib/settings');
  const { SidePanel } = await import('./SidePanel');
  joinRoom('general');
  stop = layout.startPanelLayout();
  const view = render(<SidePanel panel="chat" className="chat-panel">content</SidePanel>);
  return { layout, settings, view, divider: view.getByRole('separator') };
}

function drag(divider: HTMLElement, fromX: number, toX: number): void {
  act(() => {
    divider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, screenX: fromX }));
    divider.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, screenX: toX }));
  });
}

// The divider faces the stage (left, or right when the sidebar is), so the panel grows with a drag toward it.
it('grows a panel with a leftward drag of the divider on its left edge', async () => {
  const { layout, divider } = await mount({});
  expect(divider.className).toContain('side-panel__divider--left');

  drag(divider, 500, 460);

  expect(layout.readPanelLayout().frames.chat.width).toBe(320);
});

// A hotkey, a kick or a Space switch can hide the panel mid-drag; the release must still end the drag.
it('saves a drag released after its panel unmounted, so later widths still show', async () => {
  const { layout, settings, view, divider } = await mount({});

  drag(divider, 500, 460);
  view.unmount();
  act(() => {
    window.dispatchEvent(new MouseEvent('pointerup', { screenX: 460 }));
  });
  act(() => settings.writeSetting('chatPanelWidth', 300));

  expect(layout.readPanelLayout().frames.chat.width).toBe(300);
});

it('puts the width back and saves nothing when the drag is cancelled', async () => {
  const { layout, settings, divider } = await mount({});

  drag(divider, 500, 460);
  act(() => {
    divider.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
  });

  expect(layout.readPanelLayout().frames.chat.width).toBe(280);
  expect(window.chickadee!.saveSettings).not.toHaveBeenCalledWith(expect.objectContaining({ chatPanelWidth: expect.anything() }));
  act(() => settings.writeSetting('chatPanelWidth', 300));
  expect(layout.readPanelLayout().frames.chat.width).toBe(300);
});

it('keeps the left divider whichever column the panel sits in', async () => {
  const { divider } = await mount({
    panelLayout: [
      { type: 'single', panel: 'soundboard' },
      { type: 'single', panel: 'chat' },
    ],
  });
  expect(divider.className).toContain('side-panel__divider--left');
});

it('puts the divider on the right edge and grows with a rightward drag when the sidebar is on the right', async () => {
  const { layout, divider } = await mount({ sidebarSide: 'right' });
  expect(divider.className).toContain('side-panel__divider--right');

  drag(divider, 500, 540);

  expect(layout.readPanelLayout().frames.chat.width).toBe(320);
});

it('marks a column frame as a slot and its embedded pane as the panel', async () => {
  await mount({});
  const { SidePanel } = await import('./SidePanel');
  const { container } = render(
    <SidePanel panel="chat" column>
      <SidePanel panel="soundboard" embedded>
        pane
      </SidePanel>
    </SidePanel>,
  );
  const frame = container.firstElementChild!;
  expect(frame.hasAttribute('data-bento-slot')).toBe(true);
  expect(frame.hasAttribute('data-bento-panel')).toBe(false);
  expect(container.querySelectorAll('[data-bento-panel]')).toHaveLength(1);
  expect(container.querySelector('[data-bento-panel]')!.getAttribute('data-bento-panel')).toBe('soundboard');
});
