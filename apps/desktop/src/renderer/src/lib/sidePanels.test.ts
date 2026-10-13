import { describe, expect, it } from 'vitest';
import type { VisibleColumn } from './bentoLayout';
import {
  clampPanelWidth,
  columnFloor,
  computeDockBounds,
  computeLayout,
  dockWidthFor,
  panelFloor,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
  resolveSidebarDrag,
  roomFloorFor,
  type LayoutInput,
  roomWidthFor,
} from './sidePanels';
import {
  MIN_ROOM_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_GUTTER_PX,
  PANEL_MAX_WIDTH,
  SIDEBAR_BASE_WIDTH,
  SIDEBAR_MAX_SCALE,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MINI_WIDTH,
  SOUNDBOARD_MIN_WIDTH,
  dockSidebarScale,
  plainDockWidth,
  sidebarCapFor,
  sidebarWidthFor,
  type PanelColumn,
} from '@chickadee/shared';

/** Two single columns, chat nearest the stage. */
const SIDE_BY_SIDE: PanelColumn[] = [
  { type: 'single', panel: 'chat' },
  { type: 'single', panel: 'soundboard' },
];

/** In a room, full view, both panels closed, the full sidebar. */
const BASE: LayoutInput = {
  inRoom: true,
  chatOpen: false,
  soundboardOpen: false,
  compact: false,
  hasSpace: true,
  panelLayout: SIDE_BY_SIDE,
  chatWidth: PANEL_DEFAULT_WIDTH,
  soundboardWidth: PANEL_DEFAULT_WIDTH,
  sidebarScale: 1,
  sidebarMini: false,
  reactButton: true,
  windowWidth: 1400,
  chatFontSize: 14,
  front: null,
};

const CHAT_FLOOR = panelFloor('chat', 14);

describe('sidebarWidthFor', () => {
  it('is the rail whatever the stored scale', () => {
    expect(sidebarWidthFor(1.5, true)).toBe(SIDEBAR_MINI_WIDTH);
  });

  it('scales the full sidebar, clamping a scale from outside its range', () => {
    expect(sidebarWidthFor(1.5, false)).toBe(SIDEBAR_BASE_WIDTH * 1.5);
    expect(sidebarWidthFor(0.1, false)).toBe(SIDEBAR_BASE_WIDTH);
    expect(sidebarWidthFor(9, false)).toBe(SIDEBAR_MAX_WIDTH);
    expect(sidebarWidthFor(Number.NaN, false)).toBe(SIDEBAR_BASE_WIDTH);
  });
});

describe('resolveSidebarDrag', () => {
  const snapAt = (SIDEBAR_MINI_WIDTH + SIDEBAR_BASE_WIDTH) / 2;

  it('snaps to the rail below the midpoint between the rail and the full floor', () => {
    expect(resolveSidebarDrag(snapAt - 1, Infinity, true)).toEqual({ mini: true });
    expect(resolveSidebarDrag(0, Infinity, true)).toEqual({ mini: true });
  });

  // Between the snap point and the floor the full sidebar holds its floor, so
  // no width between the rail and the floor is ever shown.
  it('holds the full floor above the snap point', () => {
    expect(resolveSidebarDrag(snapAt, Infinity, true)).toEqual({ mini: false, scale: 1 });
    expect(resolveSidebarDrag(250, Infinity, true)).toEqual({ mini: false, scale: 1 });
  });

  it('follows the pointer up to the width cap', () => {
    expect(resolveSidebarDrag(400, Infinity, true)).toEqual({ mini: false, scale: 400 / SIDEBAR_BASE_WIDTH });
    expect(resolveSidebarDrag(900, Infinity, true)).toEqual({ mini: false, scale: SIDEBAR_MAX_SCALE });
  });

  it('stops at a smaller CSS cap, but never below the floor', () => {
    expect(resolveSidebarDrag(500, 350, true)).toEqual({ mini: false, scale: 350 / SIDEBAR_BASE_WIDTH });
    expect(resolveSidebarDrag(500, 200, true)).toEqual({ mini: false, scale: 1 });
  });

  it('never snaps when the rail is not allowed', () => {
    expect(resolveSidebarDrag(0, Infinity, false)).toEqual({ mini: false, scale: 1 });
  });
});

describe('panelFloor / columnFloor', () => {
  it('scales the chat floor with its text and keeps the soundboard at its own', () => {
    expect(panelFloor('chat', 14)).toBeCloseTo(240, 10);
    expect(panelFloor('chat', 24)).toBeCloseTo(411.43, 2);
    expect(panelFloor('soundboard', 24)).toBe(SOUNDBOARD_MIN_WIDTH);
  });

  it('treats an unreadable font size as the default', () => {
    for (const bad of [Number.NaN, 0, -3, Number.POSITIVE_INFINITY]) expect(panelFloor('chat', bad)).toBeCloseTo(240, 10);
  });

  it('is the widest floor of every panel the column shows', () => {
    const base = { index: 0, owner: 'soundboard' } as const;
    const tabs: VisibleColumn = { ...base, type: 'tabs', active: 'soundboard', tabs: ['soundboard', 'chat'] };
    const split: VisibleColumn = { ...base, type: 'split', ratio: 0.5, top: 'soundboard', bottom: 'chat' };
    const single: VisibleColumn = { ...base, type: 'single', panel: 'soundboard' };
    expect(columnFloor(tabs, 14)).toBeCloseTo(240, 10);
    expect(columnFloor(split, 14)).toBeCloseTo(240, 10);
    expect(columnFloor(single, 14)).toBe(SOUNDBOARD_MIN_WIDTH);
  });
});

describe('clampPanelWidth', () => {
  it('passes a width inside the range through, fractions included', () => {
    expect(clampPanelWidth(340, SOUNDBOARD_MIN_WIDTH)).toBe(340);
    expect(clampPanelWidth(333.5, SOUNDBOARD_MIN_WIDTH)).toBe(333.5);
  });

  it('clamps to the panel limits', () => {
    expect(clampPanelWidth(10, SOUNDBOARD_MIN_WIDTH)).toBe(SOUNDBOARD_MIN_WIDTH);
    expect(clampPanelWidth(10, CHAT_FLOOR)).toBe(CHAT_FLOOR);
    expect(clampPanelWidth(9999, SOUNDBOARD_MIN_WIDTH)).toBe(PANEL_MAX_WIDTH);
  });

  // "Unreadable" is not the same as "too small": answering a corrupt setting
  // with the narrowest panel allowed would silently shrink a panel nobody
  // touched.
  it('falls back to the DEFAULT for an unreadable value, not the floor', () => {
    expect(clampPanelWidth(Number.NaN, SOUNDBOARD_MIN_WIDTH)).toBe(PANEL_DEFAULT_WIDTH);
    expect(clampPanelWidth(Number.POSITIVE_INFINITY, SOUNDBOARD_MIN_WIDTH)).toBe(PANEL_DEFAULT_WIDTH);
    expect(clampPanelWidth(Number.NaN, panelFloor('chat', 24))).toBe(panelFloor('chat', 24));
  });
});

describe('computeLayout', () => {
  // Docking width for a panel that renders nothing would leave a gap.
  it('arranges nothing without a Space, whatever the toggles say', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, hasSpace: false, chatOpen: true, soundboardOpen: true, compact: true });
    expect(layout.columns).toEqual([]);
    expect(layout.compactPanels).toBe(false);
    const plain = plainDockWidth(SIDEBAR_BASE_WIDTH);
    expect(layout.dock).toEqual({ width: plain, min: plain, max: plain, panelCount: 0 });
  });

  it('opens chat in a Space with no room, while the soundboard stays room-only', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, chatOpen: true, soundboardOpen: true, compact: true });
    expect(layout.columns.map((c) => c.owner)).toEqual(['chat']);
  });

  // With no room to face, lounge chat is the elastic column itself.
  it('fills the full view with lounge chat, as a column with no divider to drag', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, chatOpen: true });
    expect(layout.stageChat).toBe(true);
    expect(layout.columns.map((c) => c.owner)).toEqual(['chat']);
    expect(layout.frames.chat).toMatchObject({ fill: true, divider: false });
    expect(layout.dock).toBeNull();
  });

  // A divider faces the room, because the room is what pays for the drag.
  it('gives each column in full view a divider on its stage-facing edge, and tells main nothing', () => {
    const layout = computeLayout({ ...BASE, chatOpen: true, soundboardOpen: true });
    expect(layout.stageChat).toBe(false);
    expect(layout.columns.map((c) => [c.index, c.owner])).toEqual([[0, 'chat'], [1, 'soundboard']]);
    expect(layout.frames.chat).toEqual({ width: PANEL_DEFAULT_WIDTH, floor: CHAT_FLOOR, min: CHAT_FLOOR, fill: false, divider: true });
    expect(layout.frames.soundboard).toEqual({ width: PANEL_DEFAULT_WIDTH, floor: SOUNDBOARD_MIN_WIDTH, min: SOUNDBOARD_MIN_WIDTH, fill: false, divider: true });
    expect(layout.dock).toBeNull();
  });

  it('draws no divider for a closed panel', () => {
    expect(computeLayout({ ...BASE, chatOpen: true }).frames.soundboard.divider).toBe(false);
  });

  it('follows the stored order and gives a stacked column ONE frame, its owner\'s', () => {
    const layout = computeLayout({
      ...BASE,
      chatOpen: true,
      soundboardOpen: true,
      panelLayout: [{ type: 'split', ratio: 0.5, top: 'soundboard', bottom: 'chat' }],
    });
    expect(layout.columns).toHaveLength(1);
    expect(layout.columns[0].owner).toBe('soundboard');
    expect(layout.frames.soundboard.divider).toBe(true);
    expect(layout.frames.chat.divider).toBe(false);
    const reversed = computeLayout({
      ...BASE,
      chatOpen: true,
      soundboardOpen: true,
      panelLayout: [{ type: 'single', panel: 'soundboard' }, { type: 'single', panel: 'chat' }],
    });
    expect(reversed.columns.map((c) => c.owner)).toEqual(['soundboard', 'chat']);
  });

  // The dock has no room: its one divider is the seam BETWEEN the columns, owned
  // by the outermost, so it sits on the left.
  it("gives the dock one divider, on the outermost column's left, and lets that panel fill", () => {
    const layout = computeLayout({ ...BASE, compact: true, chatOpen: true, soundboardOpen: true, chatWidth: 400 });
    expect(layout.frames.chat).toMatchObject({ width: 400, fill: false, divider: false });
    expect(layout.frames.soundboard).toMatchObject({ width: PANEL_DEFAULT_WIDTH, fill: true, divider: true });
    expect(layout.dock).toEqual({
      ...computeDockBounds({
        sidebarWidth: SIDEBAR_BASE_WIDTH,
        innerPanelsWidth: panelOuterWidth(400),
        outermostWidth: PANEL_DEFAULT_WIDTH,
        outermostFloor: SOUNDBOARD_MIN_WIDTH,
      }),
      panelCount: 2,
    });
  });

  it('counts a stacked dock column as ONE width', () => {
    const layout = computeLayout({
      ...BASE,
      compact: true,
      chatOpen: true,
      soundboardOpen: true,
      chatWidth: 400,
      panelLayout: [{ type: 'split', ratio: 0.5, top: 'chat', bottom: 'soundboard' }],
    });
    expect(layout.frames.chat).toMatchObject({ fill: true, divider: false });
    expect(layout.dock).toEqual({
      ...computeDockBounds({ sidebarWidth: SIDEBAR_BASE_WIDTH, innerPanelsWidth: 0, outermostWidth: 400, outermostFloor: CHAT_FLOOR }),
      panelCount: 1,
    });
  });

  it('gives a lone docked panel no divider, since there is no seam', () => {
    const layout = computeLayout({ ...BASE, compact: true, chatOpen: true });
    expect(layout.compactPanels).toBe(true);
    expect(layout.frames.chat).toMatchObject({ fill: true, divider: false });
    expect(layout.dock).toMatchObject({ panelCount: 1 });
  });

  it('docks chat outside a room in the compact dock', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, compact: true, chatOpen: true });
    expect(layout.stageChat).toBe(false);
    expect(layout.compactPanels).toBe(true);
  });

  // The plain dock is the sidebar alone, and without a Space the sidebar is the Space picker.
  it('shows the rail only beside something, and only with a Space', () => {
    const mini = { ...BASE, sidebarMini: true };
    expect(computeLayout(mini)).toMatchObject({ rail: true, sidebarWidth: SIDEBAR_MINI_WIDTH });
    expect(computeLayout({ ...mini, compact: true }).rail).toBe(false);
    expect(computeLayout({ ...mini, compact: true, chatOpen: true }).rail).toBe(true);
    expect(computeLayout({ ...mini, hasSpace: false }).rail).toBe(false);
    expect(computeLayout({ ...BASE, sidebarScale: 1.5 }).sidebarWidth).toBe(SIDEBAR_BASE_WIDTH * 1.5);
  });
});

describe('narrow windows', () => {
  const both = { ...BASE, chatOpen: true, soundboardOpen: true };

  // 904 - 272 - (240 + 8) - (112 + 8) - 24 = 240: the room exactly at its floor.
  it('keeps two columns while they fit at their floors and merges them one pixel short', () => {
    expect(computeLayout({ ...both, windowWidth: 904 }).columns).toHaveLength(2);
    const merged = computeLayout({ ...both, windowWidth: 903 });
    expect(merged.columns).toEqual([{ type: 'tabs', auto: true, tabs: ['chat', 'soundboard'], active: 'chat', index: -1, owner: 'chat' }]);
  });

  it('fronts the panel last brought forward', () => {
    const at = { ...both, windowWidth: 800 };
    expect(computeLayout({ ...at, front: 'soundboard' }).columns[0]).toMatchObject({ active: 'soundboard', owner: 'chat', auto: true });
    const reversed = computeLayout({ ...at, panelLayout: [{ type: 'single', panel: 'soundboard' }, { type: 'single', panel: 'chat' }] });
    expect(reversed.columns[0]).toMatchObject({ active: 'soundboard', owner: 'soundboard' });
  });

  it('never merges in the dock', () => {
    expect(computeLayout({ ...both, compact: true, windowWidth: 300 }).columns).toHaveLength(2);
  });

  it("splits a lone column's shortfall equally with the room", () => {
    const l = computeLayout({ ...BASE, chatOpen: true, windowWidth: 760 });
    expect(l.roomFloor).toBeCloseTo(228, 10);
    expect(l.frames.chat.min).toBeCloseTo(228, 10);
    expect(l.frames.chat.floor).toBeCloseTo(CHAT_FLOOR, 10);
  });

  it("caps the room's give at what the control bar leaves, and the column pays the rest", () => {
    const l = computeLayout({ ...BASE, chatOpen: true, chatFontSize: 24, windowWidth: 760 });
    expect(l.roomFloor).toBe(148);
    expect(l.frames.chat.min).toBeCloseTo(308, 0);
  });

  it('gives the room nothing beside the rail, whose bar needs all 356', () => {
    const l = computeLayout({ ...BASE, chatOpen: true, chatFontSize: 24, sidebarMini: true, windowWidth: 760 });
    expect(l.roomFloor).toBe(356);
    expect(l.frames.chat.min).toBeCloseTo(308, 0);
  });

  // 760 - 64 - 24 - (240 + 8) - (112 + 8) = 304: the room exactly at the 7-square floor, under the 8-square one.
  it('keeps two columns beside the rail only while the React button is hidden', () => {
    const rail = { ...both, sidebarMini: true, windowWidth: 760 };
    expect(computeLayout({ ...rail, reactButton: false }).columns).toHaveLength(2);
    expect(computeLayout({ ...rail, reactButton: true }).columns).toMatchObject([{ type: 'tabs', auto: true }]);
  });

  it('leaves min at the floor when everything fits', () => {
    const l = computeLayout({ ...BASE, chatOpen: true });
    expect(l.frames.chat.min).toBe(l.frames.chat.floor);
    expect(l.roomFloor).toBe(MIN_ROOM_WIDTH);
  });

  it("clamps a stored width to the column's floor, not the owner's alone", () => {
    const l = computeLayout({ ...both, soundboardWidth: 150, panelLayout: [{ type: 'tabs', active: 'soundboard', tabs: ['soundboard', 'chat'] }] });
    expect(l.frames.soundboard.width).toBeCloseTo(CHAT_FLOOR, 10);
  });
});

describe('sidebar cap', () => {
  it('leaves the minimum window exactly the base sidebar', () => {
    expect(sidebarCapFor(760)).toBe(SIDEBAR_BASE_WIDTH);
    expect(sidebarCapFor(100)).toBe(SIDEBAR_BASE_WIDTH);
  });

  it('caps the full-view sidebar by the window, not the stored scale', () => {
    expect(computeLayout({ ...BASE, sidebarScale: 1.647, windowWidth: 760 }).sidebarWidth).toBe(SIDEBAR_BASE_WIDTH);
    expect(computeLayout({ ...BASE, sidebarScale: SIDEBAR_MAX_SCALE, windowWidth: 1400 }).sidebarWidth).toBe(SIDEBAR_MAX_WIDTH);
  });

  it('does not cap the compact dock, whose window follows the sidebar', () => {
    expect(computeLayout({ ...BASE, compact: true, sidebarScale: SIDEBAR_MAX_SCALE, windowWidth: 300 }).sidebarWidth).toBe(SIDEBAR_MAX_WIDTH);
  });
});

describe('dockSidebarScale', () => {
  it('inverts the plain dock width', () => {
    for (const s of [1, 1.25, 1.5, SIDEBAR_MAX_SCALE]) {
      expect(dockSidebarScale(plainDockWidth(sidebarWidthFor(s, false)))).toBeCloseTo(s, 10);
    }
  });

  it('clamps to the scale range', () => {
    expect(dockSidebarScale(0)).toBe(1);
    expect(dockSidebarScale(10_000)).toBe(SIDEBAR_MAX_SCALE);
  });
});

describe('roomWidthFor', () => {
  // The grid spends the body's two edge paddings and the gap after the sidebar;
  // each panel's outer width already carries the gap before it.
  it('is the window less sidebar, panels and three gutters', () => {
    expect(roomWidthFor(1200, 280, 2 * (280 + PANEL_GUTTER_PX))).toBe(1200 - 280 - 576 - 3 * PANEL_GUTTER_PX);
  });
});

describe('roomFloorFor', () => {
  it('is the plain floor beside the full sidebar and grows to fit the bar beside the rail', () => {
    expect(roomFloorFor(SIDEBAR_BASE_WIDTH, true)).toBe(MIN_ROOM_WIDTH);
    expect(roomFloorFor(SIDEBAR_BASE_WIDTH, false)).toBe(MIN_ROOM_WIDTH);
    expect(roomFloorFor(SIDEBAR_MINI_WIDTH, true)).toBe(356);
    expect(roomFloorFor(SIDEBAR_MINI_WIDTH, false)).toBe(304);
    expect(computeLayout({ ...BASE, sidebarMini: true }).roomFloor).toBe(356);
    expect(computeLayout({ ...BASE, sidebarMini: true, reactButton: false }).roomFloor).toBe(304);
    expect(computeLayout(BASE).roomFloor).toBe(MIN_ROOM_WIDTH);
  });
});

describe('resolveRoomDivider', () => {
  const BASE = { startPanelWidth: PANEL_DEFAULT_WIDTH, roomWidth: 800, roomFloor: MIN_ROOM_WIDTH, floor: SOUNDBOARD_MIN_WIDTH };

  it('stops at the given floor', () => {
    expect(resolveRoomDivider({ ...BASE, roomWidth: 400, roomFloor: 356, deltaPx: 500 })).toBe(PANEL_DEFAULT_WIDTH + 44);
  });

  it('moves the panel 1:1 with the pointer', () => {
    expect(resolveRoomDivider({ ...BASE, deltaPx: 60 })).toBe(340);
    expect(resolveRoomDivider({ ...BASE, deltaPx: -60 })).toBe(220);
  });

  it('stops at the panel limits', () => {
    expect(resolveRoomDivider({ ...BASE, roomWidth: 5000, deltaPx: 5000 })).toBe(PANEL_MAX_WIDTH);
    expect(resolveRoomDivider({ ...BASE, deltaPx: -5000 })).toBe(SOUNDBOARD_MIN_WIDTH);
    expect(resolveRoomDivider({ ...BASE, floor: CHAT_FLOOR, deltaPx: -5000 })).toBeCloseTo(CHAT_FLOOR, 10);
  });

  // The room is the elastic column, so growing the panel eats it. Without this
  // the panel could squeeze the stage down to nothing.
  it('stops growing once the room would be squeezed past its floor', () => {
    const r = resolveRoomDivider({ ...BASE, roomWidth: MIN_ROOM_WIDTH + 40, deltaPx: 500 });
    expect(r).toBe(PANEL_DEFAULT_WIDTH + 40);
  });

  it('cannot grow at all when the room already sits at its floor', () => {
    expect(resolveRoomDivider({ ...BASE, roomWidth: MIN_ROOM_WIDTH, deltaPx: 200 })).toBe(
      PANEL_DEFAULT_WIDTH,
    );
  });

  // Shrinking hands width BACK to the room, so a room already at its floor must
  // not block it — only growth is bounded by headroom.
  it('can still shrink when the room is at its floor', () => {
    expect(resolveRoomDivider({ ...BASE, roomWidth: MIN_ROOM_WIDTH, deltaPx: -50 })).toBe(230);
  });
});

describe('resolveBalanceDivider', () => {
  const FLOORS = { leftFloor: SOUNDBOARD_MIN_WIDTH, rightFloor: SOUNDBOARD_MIN_WIDTH };
  const total = (r: { leftWidth: number; rightWidth: number }): number => r.leftWidth + r.rightWidth;

  it('shifts width from one panel to the other, conserving the total', () => {
    const r = resolveBalanceDivider({ ...FLOORS, startLeftWidth: 280, startRightWidth: 280, deltaPx: 60 });
    expect(r).toEqual({ leftWidth: 340, rightWidth: 220 });
    expect(total(r)).toBe(560);
  });

  it('works in the other direction too', () => {
    const r = resolveBalanceDivider({ ...FLOORS, startLeftWidth: 420, startRightWidth: 420, deltaPx: -100 });
    expect(r).toEqual({ leftWidth: 320, rightWidth: 520 });
  });

  // Conserving the total is the invariant that keeps the room and the window
  // still: if one side clamped and the other did not, the pair would change size
  // and the room would jump.
  it('conserves the total when the left panel maxes out', () => {
    const start = PANEL_MAX_WIDTH - 30;
    const r = resolveBalanceDivider({ ...FLOORS, startLeftWidth: start, startRightWidth: start, deltaPx: 500 });
    expect(r.leftWidth).toBe(PANEL_MAX_WIDTH);
    expect(total(r)).toBe(2 * start);
  });

  it('conserves the total when the right panel bottoms out', () => {
    const r = resolveBalanceDivider({ ...FLOORS, startLeftWidth: 300, startRightWidth: 240, deltaPx: 500 });
    expect(r.rightWidth).toBe(SOUNDBOARD_MIN_WIDTH);
    expect(total(r)).toBe(540);
  });

  // The floor is below the default width on purpose, so two freshly-opened
  // panels still have slack to shift between them.
  it('can shift both ways from two default-width panels', () => {
    const start = { ...FLOORS, startLeftWidth: PANEL_DEFAULT_WIDTH, startRightWidth: PANEL_DEFAULT_WIDTH };
    expect(resolveBalanceDivider({ ...start, deltaPx: 70 }).leftWidth).toBe(350);
    expect(resolveBalanceDivider({ ...start, deltaPx: -70 }).leftWidth).toBe(210);
    expect(resolveBalanceDivider({ ...start, deltaPx: -500 }).leftWidth).toBe(SOUNDBOARD_MIN_WIDTH);
  });
});

describe('dockWidthFor / resolveDockEdge', () => {
  // The dock owes ONE more gutter than the panels carry: in full view a panel's
  // inner gap is paid for by whatever sits there, and for the first panel that
  // is the room's padding. The dock has no room.
  it('adds the gutter the dock owes for its first panel', () => {
    expect(dockWidthFor(280, panelOuterWidth(280))).toBe(280 + 288 + 8);
    expect(dockWidthFor(280, panelOuterWidth(280) * 2)).toBe(280 + 576 + 8);
  });

  it('gives the whole change to the outermost panel', () => {
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, dockWidth: 880, sidebarWidth: 280, innerPanelsWidth: 288 })).toBe(296);
  });

  it('handles the single-panel dock', () => {
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, dockWidth: 592, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(296);
  });

  it('clamps to the panel limits rather than following the dock past them', () => {
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, dockWidth: 400, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(
      SOUNDBOARD_MIN_WIDTH,
    );
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, dockWidth: 4000, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(
      PANEL_MAX_WIDTH,
    );
  });

  // The round-trip is the invariant that matters: a dock sized from the panels
  // must invert straight back to them, or every edge-drag event would nudge the
  // width a little and the panels would creep.
  it('round-trips dockWidthFor for one and two panels', () => {
    const sidebar = 280;
    const soundboard = 360;
    expect(
      resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH,
        dockWidth: dockWidthFor(sidebar, panelOuterWidth(soundboard)),
        sidebarWidth: sidebar,
        innerPanelsWidth: 0,
      }),
    ).toBe(soundboard);

    const chat = panelOuterWidth(330);
    expect(
      resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH,
        dockWidth: dockWidthFor(sidebar, chat + panelOuterWidth(soundboard)),
        sidebarWidth: sidebar,
        innerPanelsWidth: chat,
      }),
    ).toBe(soundboard);
  });

  // The same invariant where main speaks, in WINDOW px: above 100% UI Scale a
  // whole-CSS-px panel width cannot land on every window width.
  it('round-trips every window width at any UI Scale', () => {
    const toWindowPx = (css: number, scale: number): number => Math.round(css * scale);
    for (const scale of [1.1, 1.2, 1.3, 1.4, 1.5]) {
      for (const [sidebarWidth, innerPanelsWidth] of [[280, 0], [280 * 1.37, panelOuterWidth(400)], [SIDEBAR_MINI_WIDTH, 0]] as const) {
        const { min, max } = computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH, sidebarWidth, innerPanelsWidth, outermostWidth: PANEL_DEFAULT_WIDTH });
        for (let px = toWindowPx(min, scale); px <= toWindowPx(max, scale); px++) {
          const outermostWidth = resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, dockWidth: px / scale, sidebarWidth, innerPanelsWidth });
          expect(toWindowPx(computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH, sidebarWidth, innerPanelsWidth, outermostWidth }).width, scale)).toBe(px);
        }
      }
    }
  });
});

describe('computeDockBounds', () => {
  it('sizes the dock from its panels, the inner one fixed at every width', () => {
    expect(computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH, sidebarWidth: 280, innerPanelsWidth: 0, outermostWidth: 300 })).toEqual({
      width: 280 + 308 + 8,
      min: 280 + (SOUNDBOARD_MIN_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
      max: 280 + (PANEL_MAX_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
    });
    const inner = panelOuterWidth(330);
    expect(computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH, sidebarWidth: 280, innerPanelsWidth: inner, outermostWidth: 250 })).toEqual({
      width: 280 + inner + 258 + 8,
      min: 280 + inner + (SOUNDBOARD_MIN_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
      max: 280 + inner + (PANEL_MAX_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
    });
  });

  // Budget one gutter fewer and the dock lands 8px short of its own contents,
  // squeezing the panels below the minimum the divider drag enforces.
  it('fits every panel at its minimum, with a gutter on each of the n+1 seams', () => {
    for (const n of [1, 2]) {
      const { min } = computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH,
        sidebarWidth: 280,
        innerPanelsWidth: (n - 1) * panelOuterWidth(SOUNDBOARD_MIN_WIDTH),
        outermostWidth: SOUNDBOARD_MIN_WIDTH,
      });
      expect(min).toBe(280 + n * SOUNDBOARD_MIN_WIDTH + PANEL_GUTTER_PX * (n + 1));
    }
  });

  it('takes the outermost panel exactly to its limits at either end of the range', () => {
    const panels = { sidebarWidth: 280, innerPanelsWidth: panelOuterWidth(330) };
    const { min, max } = computeDockBounds({ outermostFloor: SOUNDBOARD_MIN_WIDTH, ...panels, outermostWidth: 300 });
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, ...panels, dockWidth: min })).toBe(SOUNDBOARD_MIN_WIDTH);
    expect(resolveDockEdge({ floor: SOUNDBOARD_MIN_WIDTH, ...panels, dockWidth: max })).toBe(PANEL_MAX_WIDTH);
  });
});
