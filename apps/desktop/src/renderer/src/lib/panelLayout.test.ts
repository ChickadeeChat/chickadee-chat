// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PANEL_LAYOUT, SIDEBAR_BASE_WIDTH, SIDEBAR_MINI_WIDTH, type PanelColumn, type PersistedSettings, type SpaceInfo } from '@chickadee/shared';
import { computeDockBounds, panelFloor, panelOuterWidth } from './sidePanels';

/**
 * The layout module end to end: settings and the current room in, the window
 * bridge out, with a recording bridge standing in for main.
 */

const SIDE_BY_SIDE: PanelColumn[] = [
  { type: 'single', panel: 'chat' },
  { type: 'single', panel: 'soundboard' },
];
const SPACE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [{ id: 'general', label: 'General', icon: 'hash' }] };

type Bridge = Record<'setCompact' | 'setOverlayExpand' | 'resetPosition', ReturnType<typeof vi.fn>> & {
  /** The docked window's OS edge was dragged to `px`. */
  push: (px: number) => void;
};

let layout: typeof import('./panelLayout');
let settings: typeof import('./settings');
let bridge: Bridge;
let saves: Partial<PersistedSettings>[];
let stop: () => void;

/** A fresh renderer in the one room of a Space, the layout started. */
async function setup(initial: Partial<PersistedSettings> = {}): Promise<void> {
  let onWidth: ((px: number) => void) | null = null;
  saves = [];
  bridge = {
    setCompact: vi.fn(),
    setOverlayExpand: vi.fn(),
    resetPosition: vi.fn(),
    push: (px) => onWidth?.(px),
  };
  window.chickadee = {
    settings: { userId: 'me', spaces: [SPACE], activeSpaceId: SPACE.id, ...initial },
    saveSettings: (partial: Partial<PersistedSettings>) => { saves.push(partial); return Promise.resolve(); },
    windowControls: {
      setCompact: bridge.setCompact,
      setOverlayExpand: bridge.setOverlayExpand,
      resetPosition: bridge.resetPosition,
      onCompactWidthChanged: (listener: (px: number) => void) => {
        onWidth = listener;
        return () => {
          onWidth = null;
        };
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  vi.stubGlobal('innerWidth', 1600);
  vi.resetModules();
  settings = await import('./settings');
  const room = await import('./currentRoom');
  room.joinRoom('general');
  layout = await import('./panelLayout');
  stop = layout.startPanelLayout();
}

type Start = (e: React.PointerEvent<HTMLElement>) => void;

/** Presses a handle with `start`, as the pointerdown that begins a resize drag. */
function press(start: Start): { move: (dx: number, dy?: number) => void; up: () => void; cancel: () => void } {
  const handle = document.createElement('div');
  handle.setPointerCapture = () => {};
  start({ button: 0, pointerId: 1, screenX: 0, screenY: 0, currentTarget: handle, preventDefault() {} } as unknown as React.PointerEvent<HTMLElement>);
  const fire = (type: string, init: MouseEventInit = {}): void => void window.dispatchEvent(new MouseEvent(type, init));
  return {
    move: (dx, dy = 0) => fire('pointermove', { screenX: dx, screenY: dy }),
    up: () => fire('pointerup'),
    cancel: () => fire('pointercancel'),
  };
}

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

const lastDock = (): { width: number; min: number; max: number; panelCount: number } =>
  bridge.setCompact.mock.lastCall![1] as { width: number; min: number; max: number; panelCount: number };

describe('the dock', () => {
  it('docks the open panels in window px at the UI Scale, and leaves', async () => {
    await setup({ compactMode: true, chatVisible: true, soundboardPanelVisible: true, chatPanelWidth: 400, uiScale: 1.2, panelLayout: SIDE_BY_SIDE });
    const css = computeDockBounds({ sidebarWidth: SIDEBAR_BASE_WIDTH, innerPanelsWidth: panelOuterWidth(400), outermostWidth: 280, outermostFloor: panelFloor(14) });
    expect(bridge.setCompact).toHaveBeenLastCalledWith(true, {
      width: Math.round(css.width * 1.2),
      min: Math.round(css.min * 1.2),
      max: Math.round(css.max * 1.2),
      panelCount: 2,
    });

    settings.writeSetting('compactMode', false);

    expect(bridge.setCompact).toHaveBeenLastCalledWith(false);
  });

  it('trades width between its two panels, keeping its own, and saves both in one write', async () => {
    await setup({ compactMode: true, chatVisible: true, soundboardPanelVisible: true, panelLayout: SIDE_BY_SIDE });
    const docked = lastDock();
    saves = [];

    const drag = press((e) => layout.startDividerDrag(e, 'soundboard'));
    drag.move(-40);

    expect(lastDock()).toMatchObject({ width: docked.width, min: docked.min - 40, max: docked.max - 40 });
    expect(layout.readPanelLayout().frames).toMatchObject({ chat: { width: 240 }, soundboard: { width: 320 } });
    const calls = bridge.setCompact.mock.calls.length;

    drag.up();

    expect(saves).toEqual([{ chatPanelWidth: 240, soundboardPanelWidth: 320 }]);
    expect(bridge.setCompact).toHaveBeenCalledTimes(calls);
  });

  // Main already has a width the window reported, and at 120% a whole CSS px
  // cannot land on every window width, so the round trip must be exact.
  it("saves the width an OS edge drag implies, sends none of it back, and returns to it exactly", async () => {
    await setup({ compactMode: true, chatVisible: true, soundboardPanelVisible: true, uiScale: 1.2, panelLayout: SIDE_BY_SIDE });
    const docked = lastDock();
    const calls = bridge.setCompact.mock.calls.length;

    for (let px = docked.width + 1; px <= docked.width + 12; px++) bridge.push(px);

    expect(bridge.setCompact).toHaveBeenCalledTimes(calls);
    expect(saves.at(-1)).toHaveProperty('soundboardPanelWidth');
    for (let px = docked.width + 1; px <= docked.width + 12; px++) {
      bridge.push(px);
      settings.writeSetting('compactMode', false);
      settings.writeSetting('compactMode', true);
      expect(lastDock().width).toBe(px);
    }
  });

  // The plain dock draws no sidebar handle; a drag reaches it only when its last panel closes mid-drag.
  it('follows a sidebar drag in the plain dock live, saves on release, and takes an edge drag as the sidebar', async () => {
    await setup({ compactMode: true, uiScale: 1.2 });
    saves = [];

    const drag = press(layout.startSidebarDrag);
    drag.move(SIDEBAR_BASE_WIDTH * 0.5);

    expect(lastDock().width).toBe(Math.round((SIDEBAR_BASE_WIDTH * 1.5 + 16) * 1.2));
    expect(saves).toEqual([]);

    drag.up();

    expect(saves).toEqual([{ sidebarMini: false, sidebarWidthScale: 1.5 }]);
    const calls = bridge.setCompact.mock.calls.length;

    bridge.push((SIDEBAR_BASE_WIDTH * 1.25 + 16) * 1.2);

    expect(saves.at(-1)).toEqual({ sidebarWidthScale: 1.25 });
    expect(bridge.setCompact).toHaveBeenCalledTimes(calls);
  });

  it('widens for an open overlay at the UI Scale, once, and asks nothing of full view', async () => {
    await setup({ compactMode: true, uiScale: 1.2 });

    layout.setOverlayWidth(960);
    layout.setOverlayWidth(960);
    layout.setOverlayWidth(0);
    settings.writeSetting('compactMode', false);
    layout.setOverlayWidth(960);

    expect(bridge.setOverlayExpand.mock.calls).toEqual([[0], [1152], [0]]);
  });

  // A renderer reloaded under an open overlay would otherwise leave main holding the dock widened.
  it('tells main at start that no overlay is open', async () => {
    await setup({ compactMode: true });
    expect(bridge.setOverlayExpand.mock.calls).toEqual([[0]]);
  });
});

describe('full view', () => {
  it('moves only the dragged panel, tells main nothing, and saves once, on release', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true });
    const before = layout.readPanelLayout();
    const calls = bridge.setCompact.mock.calls.length;
    saves = [];

    bridge.push(900);
    const drag = press((e) => layout.startDividerDrag(e, 'chat'));
    drag.move(-40);
    drag.move(-60);

    const during = layout.readPanelLayout();
    expect(during.frames.chat.width).toBe(340);
    // Kept as they were, so their readers do not re-render mid-drag.
    expect(during.frames.soundboard).toBe(before.frames.soundboard);
    expect(during.columns).toBe(before.columns);
    expect(saves).toEqual([]);

    drag.up();

    expect(saves).toEqual([{ chatPanelWidth: 340 }]);
    expect(bridge.setCompact).toHaveBeenCalledTimes(calls);
  });
});

describe('the panel columns', () => {
  const stacked = [{ type: 'split' as const, ratio: 0.5, top: 'chat' as const, bottom: 'soundboard' as const }];

  it('writes a drop into the persisted column list', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true });
    saves = [];

    layout.dropPanel('soundboard', 'chat', 'split-bottom');

    expect(saves).toEqual([{ panelLayout: stacked }]);
    expect(layout.readPanelLayout().columns).toHaveLength(1);
  });

  it('holds a split drag as a draft and saves once, on release', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: stacked });
    saves = [];

    const drag = press((e) => layout.startSplitDrag(e, 0, 0.5, 100));
    drag.move(0, -20);
    drag.move(0, 10);

    expect(saves).toEqual([]);
    expect(layout.readPanelLayout().columns[0]).toMatchObject({ type: 'split', ratio: 0.6 });

    drag.up();

    expect(saves).toEqual([{ panelLayout: [{ ...stacked[0], ratio: 0.6 }] }]);
  });

  it('puts a cancelled split drag back and saves nothing', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: stacked });
    saves = [];

    const drag = press((e) => layout.startSplitDrag(e, 0, 0.5, 100));
    drag.move(0, 20);
    expect(layout.readPanelLayout().columns[0]).toMatchObject({ ratio: 0.7 });
    drag.cancel();

    expect(layout.readPanelLayout().columns[0]).toMatchObject({ ratio: 0.5 });
    expect(saves).toEqual([]);
  });

  it('switches tabs and pops a panel out in place', async () => {
    await setup({
      chatVisible: true,
      soundboardPanelVisible: true,
      panelLayout: [{ type: 'tabs', active: 'chat', tabs: ['chat', 'soundboard'] }],
    });
    saves = [];

    layout.selectTab(0, 'soundboard');
    expect(saves.at(-1)).toEqual({ panelLayout: [{ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] }] });

    layout.popOutPanel('soundboard');
    expect(layout.readPanelLayout().columns.map((c) => c.owner)).toEqual(['chat', 'soundboard']);
  });

  it('merges two columns into one tab group in screen order, the merged panel in front', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: SIDE_BY_SIDE });
    saves = [];

    layout.mergePanel('soundboard', 'chat');

    expect(saves).toEqual([{ panelLayout: [{ type: 'tabs', active: 'soundboard', tabs: ['chat', 'soundboard'] }] }]);
  });

  it('is not written by opening or closing a panel', async () => {
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: stacked });
    saves = [];

    settings.writeSetting('soundboardPanelVisible', false);

    expect(saves).toEqual([{ soundboardPanelVisible: false }]);
    expect(layout.readPanelLayout().columns[0]).toMatchObject({ type: 'single', panel: 'chat' });
  });
});

describe("the narrow window's tab group", () => {
  async function narrow(): Promise<void> {
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: SIDE_BY_SIDE });
    vi.stubGlobal('innerWidth', 800);
    window.dispatchEvent(new Event('resize'));
    saves = [];
  }

  it('fronts the panel just shown, and writes no layout for it', async () => {
    await narrow();
    expect(layout.readPanelLayout().columns[0]).toMatchObject({ auto: true, active: 'chat' });

    layout.showPanel('soundboard');

    expect(layout.readPanelLayout().columns[0]).toMatchObject({ auto: true, active: 'soundboard' });
    expect(saves.every((save) => !('panelLayout' in save))).toBe(true);
  });

  it('brings a tab forward without writing anything', async () => {
    await narrow();

    layout.frontPanel('soundboard');

    expect(layout.readPanelLayout().columns[0]).toMatchObject({ auto: true, active: 'soundboard' });
    expect(saves).toEqual([]);
  });
});

describe('the sidebar', () => {
  it('keeps the full width a drag passed through when it ends in the rail', async () => {
    await setup({ sidebarWidthScale: 1.5 });

    const drag = press(layout.startSidebarDrag);
    drag.move(-SIDEBAR_BASE_WIDTH * 0.5);
    drag.move(-SIDEBAR_BASE_WIDTH * 1.5);
    expect(layout.readPanelLayout()).toMatchObject({ rail: true, sidebarWidth: SIDEBAR_MINI_WIDTH });
    drag.up();

    expect(settings.readSetting('sidebarWidthScale')).toBe(1.5);
    layout.toggleSidebarRail();
    expect(layout.readPanelLayout().sidebarWidth).toBe(SIDEBAR_BASE_WIDTH * 1.5);
  });

  it("publishes the sidebar's width for the CSS, live during a drag", async () => {
    await setup({ sidebarWidthScale: 1.25 });
    const published = (): string => document.documentElement.style.getPropertyValue('--sidebar-width');
    expect(published()).toBe(`${SIDEBAR_BASE_WIDTH * 1.25}px`);

    const drag = press(layout.startSidebarDrag);
    drag.move(SIDEBAR_BASE_WIDTH * 0.25);
    expect(published()).toBe(`${SIDEBAR_BASE_WIDTH * 1.5}px`);

    drag.move(-SIDEBAR_BASE_WIDTH * 1.25);
    expect(published()).toBe('64px');
    drag.cancel();
  });

  it('sends the dock its original width again when a sidebar drag is cancelled', async () => {
    await setup({ compactMode: true, chatVisible: true });
    const docked = lastDock();
    saves = [];

    const drag = press(layout.startSidebarDrag);
    drag.move(SIDEBAR_BASE_WIDTH * 0.25);
    expect(lastDock().width).not.toBe(docked.width);
    drag.cancel();

    expect(lastDock()).toEqual(docked);
    expect(saves).toEqual([]);
  });

  it('saves nothing for a divider pressed and released without moving', async () => {
    await setup({ chatVisible: true });
    saves = [];

    press((e) => layout.startDividerDrag(e, 'chat')).up();

    expect(saves).toEqual([]);
  });
});

describe.each(['left', 'right'] as const)('the dock with the sidebar on the %s', (sidebarSide) => {
  // A layout painted at the old window size stretches or squeezes every column until the window catches up.
  it('tells the window at once but holds the new layout until it has resized', async () => {
    await setup({ compactMode: true, chatVisible: true, panelLayout: SIDE_BY_SIDE, sidebarSide });
    const before = layout.readPanelLayout();

    layout.togglePanel('soundboard');

    expect(lastDock().width).toBeGreaterThan(before.dock!.width);
    expect(layout.readPanelLayout()).toBe(before);
    window.dispatchEvent(new Event('resize'));
    expect(layout.readPanelLayout().columns).toHaveLength(2);
  });

  it('applies the held layout anyway when no resize comes', async () => {
    await setup({ compactMode: true, chatVisible: true, sidebarSide });
    vi.useFakeTimers();
    try {
      layout.toggleSidebarRail();
      vi.runAllTimers();
      expect(layout.readPanelLayout().rail).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Reset layout', () => {
  it('recentres the window before the dock hears of the default sizes, saved in one write', async () => {
    await setup({ compactMode: true, chatVisible: true, chatPanelWidth: 400, sidebarWidthScale: 1.5, sidebarMini: true, sidebarSide: 'right' });
    const heard: string[] = [];
    bridge.resetPosition.mockImplementation(() => heard.push('reset'));
    bridge.setCompact.mockImplementation(() => heard.push('dock'));
    saves = [];

    layout.resetLayout();

    expect(heard).toEqual(['reset', 'dock']);
    expect(saves).toEqual([{ sidebarWidthScale: 1, sidebarMini: false, chatPanelWidth: 280, soundboardPanelWidth: 280, panelLayout: DEFAULT_PANEL_LAYOUT, sidebarSide: 'left', controlBarSide: 'bottom' }]);
  });
});

describe('setting effects', () => {
  it('closes the chat panel when chat turns off', async () => {
    await setup({ chatVisible: true });
    settings.writeSetting('chatEnabled', false);
    expect(settings.readSetting('chatVisible')).toBe(false);
  });

  it('closes the soundboard when it or its button turns off, but a bound key still opens it with only the button hidden', async () => {
    await setup({ soundboardPanelVisible: true });
    settings.writeSetting('soundboardButtonEnabled', false);
    expect(settings.readSetting('soundboardPanelVisible')).toBe(false);

    layout.showPanel('soundboard');
    expect(settings.readSetting('soundboardPanelVisible')).toBe(true);

    settings.writeSetting('soundboardEnabled', false);
    expect(settings.readSetting('soundboardPanelVisible')).toBe(false);
  });

  it('shows no soundboard while it is off, whatever was remembered', async () => {
    await setup({ soundboardPanelVisible: true, soundboardEnabled: false });
    expect(layout.isPanelShown('soundboard')).toBe(false);
  });

  it('hidePanel closes a background tab without fronting it or touching the layout', async () => {
    const tabs: PanelColumn[] = [{ type: 'tabs', tabs: ['chat', 'soundboard'], active: 'chat' }];
    await setup({ chatVisible: true, soundboardPanelVisible: true, panelLayout: tabs });
    saves = [];

    layout.hidePanel('soundboard');

    expect(settings.readSetting('soundboardPanelVisible')).toBe(false);
    expect(settings.readSetting('panelLayout')).toEqual(tabs);
    expect(saves.every((save) => !('panelLayout' in save))).toBe(true);
  });

  it('writes nothing when an unavailable panel is toggled or shown', async () => {
    await setup({ chatEnabled: false, soundboardEnabled: false });
    saves.length = 0;
    layout.togglePanel('chat');
    layout.showPanel('chat');
    layout.togglePanel('soundboard');
    layout.showPanel('soundboard');
    expect(saves).toEqual([]);
    expect(settings.readSetting('chatVisible')).toBe(false);
    expect(settings.readSetting('soundboardPanelVisible')).toBe(false);
  });
});
