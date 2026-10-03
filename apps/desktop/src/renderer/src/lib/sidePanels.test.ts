import { describe, expect, it } from 'vitest';
import {
  PANEL_DEFAULT_WIDTH,
  SIDEBAR_BASE_WIDTH,
  SIDEBAR_MINI_WIDTH,
  arrangePanels,
  orderPanels,
  clampPanelWidth,
  computeDockBounds,
  computeLayout,
  dockWidthFor,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
  resolveSidebarDrag,
  sidebarWidthFor,
  type LayoutInput,
} from './sidePanels';
import { MIN_ROOM_WIDTH, PANEL_GUTTER_PX, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH } from '@chickadee/shared';

/** In a room, full view, both panels closed on the right, the full sidebar. */
const BASE: LayoutInput = {
  inRoom: true,
  chatOpen: false,
  soundboardOpen: false,
  compact: false,
  hasSpace: true,
  chatSide: 'right',
  soundboardSide: 'right',
  swapped: false,
  chatWidth: PANEL_DEFAULT_WIDTH,
  soundboardWidth: PANEL_DEFAULT_WIDTH,
  sidebarScale: 1,
  sidebarMini: false,
};

describe('sidebarWidthFor', () => {
  it('is the rail whatever the stored scale', () => {
    expect(sidebarWidthFor(1.5, true)).toBe(SIDEBAR_MINI_WIDTH);
  });

  it('scales the full sidebar, clamping a scale from outside its range', () => {
    expect(sidebarWidthFor(1.5, false)).toBe(420);
    expect(sidebarWidthFor(0.1, false)).toBe(SIDEBAR_BASE_WIDTH);
    expect(sidebarWidthFor(9, false)).toBe(SIDEBAR_BASE_WIDTH * 2);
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
  // no width between the rail and 280 is ever shown.
  it('holds the full floor above the snap point', () => {
    expect(resolveSidebarDrag(snapAt, Infinity, true)).toEqual({ mini: false, scale: 1 });
    expect(resolveSidebarDrag(250, Infinity, true)).toEqual({ mini: false, scale: 1 });
  });

  it('follows the pointer up to the 2x cap', () => {
    expect(resolveSidebarDrag(420, Infinity, true)).toEqual({ mini: false, scale: 1.5 });
    expect(resolveSidebarDrag(900, Infinity, true)).toEqual({ mini: false, scale: 2 });
  });

  it('stops at a smaller CSS cap, but never below the floor', () => {
    expect(resolveSidebarDrag(500, 350, true)).toEqual({ mini: false, scale: 350 / SIDEBAR_BASE_WIDTH });
    expect(resolveSidebarDrag(500, 200, true)).toEqual({ mini: false, scale: 1 });
  });

  it('never snaps when the rail is not allowed', () => {
    expect(resolveSidebarDrag(0, Infinity, false)).toEqual({ mini: false, scale: 1 });
  });
});

describe('clampPanelWidth', () => {
  it('passes a width inside the range through, fractions included', () => {
    expect(clampPanelWidth(340)).toBe(340);
    expect(clampPanelWidth(333.5)).toBe(333.5);
  });

  it('clamps to the panel limits', () => {
    expect(clampPanelWidth(10)).toBe(PANEL_MIN_WIDTH);
    expect(clampPanelWidth(9999)).toBe(PANEL_MAX_WIDTH);
  });

  // "Unreadable" is not the same as "too small": answering a corrupt setting
  // with the narrowest panel allowed would silently shrink a panel nobody
  // touched.
  it('falls back to the DEFAULT for an unreadable value, not the floor', () => {
    expect(clampPanelWidth(Number.NaN)).toBe(PANEL_DEFAULT_WIDTH);
    expect(clampPanelWidth(Number.POSITIVE_INFINITY)).toBe(PANEL_DEFAULT_WIDTH);
  });
});

describe('computeLayout', () => {
  // Docking width for a panel that renders nothing would leave a gap.
  it('arranges nothing without a Space, whatever the toggles say', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, hasSpace: false, chatOpen: true, soundboardOpen: true, compact: true });
    expect(layout.arrangement.order).toEqual([]);
    expect(layout.compactPanels).toBe(false);
    expect(layout.dock).toEqual({ width: 280, min: 280, max: 280, panelCount: 0 });
  });

  it('opens chat in a Space with no room, while the soundboard stays room-only', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, chatOpen: true, soundboardOpen: true });
    expect(layout.arrangement.order).toEqual(['chat']);
  });

  // With no room to face, lounge chat is the elastic column itself.
  it('fills the full view with lounge chat, with no divider to drag', () => {
    const layout = computeLayout({ ...BASE, inRoom: false, chatOpen: true });
    expect(layout.frames.chat).toMatchObject({ fill: true, divider: null });
    expect(layout.dock).toBeNull();
  });

  // A divider faces the room, because the room is what pays for the drag.
  it('gives each open panel in full view a divider facing the room, and tells main nothing', () => {
    const layout = computeLayout({ ...BASE, chatOpen: true, soundboardOpen: true, soundboardSide: 'left' });
    expect(layout.frames.chat).toEqual({ side: 'right', width: PANEL_DEFAULT_WIDTH, fill: false, divider: 'left' });
    expect(layout.frames.soundboard).toEqual({ side: 'left', width: PANEL_DEFAULT_WIDTH, fill: false, divider: 'right' });
    expect(layout.dock).toBeNull();
  });

  it('draws no divider for a closed panel', () => {
    expect(computeLayout({ ...BASE, chatOpen: true }).frames.soundboard.divider).toBeNull();
  });

  // The dock has no room: its one divider is the seam BETWEEN the panels, owned
  // by the outermost, so it sits on the left whatever the panel's side says.
  it("gives the dock one divider, on the outermost panel's left, and lets that panel fill", () => {
    const layout = computeLayout({ ...BASE, compact: true, chatOpen: true, soundboardOpen: true, chatWidth: 400 });
    expect(layout.frames.chat).toEqual({ side: 'right', width: 400, fill: false, divider: null });
    expect(layout.frames.soundboard).toEqual({ side: 'right', width: PANEL_DEFAULT_WIDTH, fill: true, divider: 'left' });
    expect(layout.dock).toEqual({
      ...computeDockBounds({ sidebarWidth: 280, innerPanelsWidth: panelOuterWidth(400), outermostWidth: PANEL_DEFAULT_WIDTH }),
      panelCount: 2,
    });
  });

  it('gives a lone docked panel no divider, since there is no seam', () => {
    const layout = computeLayout({ ...BASE, compact: true, chatOpen: true });
    expect(layout.compactPanels).toBe(true);
    expect(layout.frames.chat).toMatchObject({ fill: true, divider: null });
    expect(layout.dock).toMatchObject({ panelCount: 1 });
  });

  // The plain dock IS the sidebar, and without a Space the sidebar is the Space picker.
  it('shows the rail only beside something, and only with a Space', () => {
    const mini = { ...BASE, sidebarMini: true };
    expect(computeLayout(mini)).toMatchObject({ rail: true, sidebarWidth: SIDEBAR_MINI_WIDTH });
    expect(computeLayout({ ...mini, compact: true }).rail).toBe(false);
    expect(computeLayout({ ...mini, compact: true, chatOpen: true }).rail).toBe(true);
    expect(computeLayout({ ...mini, hasSpace: false }).rail).toBe(false);
    expect(computeLayout({ ...BASE, sidebarScale: 1.5 }).sidebarWidth).toBe(SIDEBAR_BASE_WIDTH * 1.5);
  });

  it('orders the title-bar toggles whether the panels are open or not', () => {
    expect(computeLayout({ ...BASE, swapped: true }).order).toEqual(['soundboard', 'chat']);
  });
});

describe('orderPanels', () => {
  it('orders a stacked pair by the swap setting', () => {
    expect(orderPanels({ chatSide: 'right', soundboardSide: 'right', swapped: false })).toEqual([
      'chat',
      'soundboard',
    ]);
    expect(orderPanels({ chatSide: 'left', soundboardSide: 'left', swapped: true })).toEqual([
      'soundboard',
      'chat',
    ]);
  });

  // The swap setting is disabled in Settings once the sides differ, so it can be
  // left true from an earlier same-side arrangement — the sides have to win, or
  // the title-bar toggles order themselves opposite to the panels they open.
  it('lets the sides win when they differ, whatever the stale swap says', () => {
    for (const swapped of [false, true]) {
      expect(orderPanels({ chatSide: 'left', soundboardSide: 'right', swapped })).toEqual([
        'chat',
        'soundboard',
      ]);
      expect(orderPanels({ chatSide: 'right', soundboardSide: 'left', swapped })).toEqual([
        'soundboard',
        'chat',
      ]);
    }
  });
});

describe('arrangePanels', () => {
  const OPEN = { open: true, side: 'right' as const };

  it('puts each panel on its own side, room-first order left to right', () => {
    expect(
      arrangePanels({
        chat: { open: true, side: 'left' },
        soundboard: { open: true, side: 'right' },
        swapped: false,
      }),
    ).toEqual({ left: ['chat'], right: ['soundboard'], order: ['chat', 'soundboard'] });
  });

  it('stacks both on one side, chat nearest the room by default', () => {
    expect(arrangePanels({ chat: OPEN, soundboard: OPEN, swapped: false }).right).toEqual([
      'chat',
      'soundboard',
    ]);
  });

  // The two side settings alone cannot express order — with one panel on each
  // side there is nothing to reorder — which is the whole reason `swapped` is a
  // separate setting rather than derived.
  it('swaps the order within a side', () => {
    expect(arrangePanels({ chat: OPEN, soundboard: OPEN, swapped: true }).right).toEqual([
      'soundboard',
      'chat',
    ]);
  });

  it('swaps both sides consistently when they are stacked left', () => {
    const left = { open: true, side: 'left' as const };
    expect(arrangePanels({ chat: left, soundboard: left, swapped: true }).left).toEqual([
      'soundboard',
      'chat',
    ]);
  });

  it('omits closed panels from every list', () => {
    const r = arrangePanels({
      chat: { open: false, side: 'right' },
      soundboard: OPEN,
      swapped: false,
    });
    expect(r).toEqual({ left: [], right: ['soundboard'], order: ['soundboard'] });
  });

  // `order` is DOM order, and with the room hidden that IS the dock's order —
  // which is what decides the outermost (elastic) panel in compact.
  it('reports DOM order across both sides', () => {
    expect(
      arrangePanels({
        chat: { open: true, side: 'right' },
        soundboard: { open: true, side: 'left' },
        swapped: false,
      }).order,
    ).toEqual(['soundboard', 'chat']);
  });
});

describe('resolveRoomDivider', () => {
  const BASE = { startPanelWidth: PANEL_DEFAULT_WIDTH, roomWidth: 800 };

  it('moves the panel 1:1 with the pointer', () => {
    expect(resolveRoomDivider({ ...BASE, deltaPx: 60 })).toBe(340);
    expect(resolveRoomDivider({ ...BASE, deltaPx: -60 })).toBe(220);
  });

  it('stops at the panel limits', () => {
    expect(resolveRoomDivider({ ...BASE, roomWidth: 5000, deltaPx: 5000 })).toBe(PANEL_MAX_WIDTH);
    expect(resolveRoomDivider({ ...BASE, deltaPx: -5000 })).toBe(PANEL_MIN_WIDTH);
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
  const total = (r: { leftWidth: number; rightWidth: number }): number => r.leftWidth + r.rightWidth;

  it('shifts width from one panel to the other, conserving the total', () => {
    const r = resolveBalanceDivider({ startLeftWidth: 280, startRightWidth: 280, deltaPx: 60 });
    expect(r).toEqual({ leftWidth: 340, rightWidth: 220 });
    expect(total(r)).toBe(560);
  });

  it('works in the other direction too', () => {
    const r = resolveBalanceDivider({ startLeftWidth: 420, startRightWidth: 420, deltaPx: -100 });
    expect(r).toEqual({ leftWidth: 320, rightWidth: 520 });
  });

  // Conserving the total is the invariant that keeps the room and the window
  // still: if one side clamped and the other did not, the pair would change size
  // and the room would jump.
  it('conserves the total when the left panel maxes out', () => {
    const start = PANEL_MAX_WIDTH - 30;
    const r = resolveBalanceDivider({ startLeftWidth: start, startRightWidth: start, deltaPx: 500 });
    expect(r.leftWidth).toBe(PANEL_MAX_WIDTH);
    expect(total(r)).toBe(2 * start);
  });

  it('conserves the total when the right panel bottoms out', () => {
    const r = resolveBalanceDivider({ startLeftWidth: 300, startRightWidth: 240, deltaPx: 500 });
    expect(r.rightWidth).toBe(PANEL_MIN_WIDTH);
    expect(total(r)).toBe(540);
  });

  // The floor is below the default width on purpose, so two freshly-opened
  // panels still have slack to shift between them.
  it('can shift both ways from two default-width panels', () => {
    const start = { startLeftWidth: PANEL_DEFAULT_WIDTH, startRightWidth: PANEL_DEFAULT_WIDTH };
    expect(resolveBalanceDivider({ ...start, deltaPx: 70 }).leftWidth).toBe(350);
    expect(resolveBalanceDivider({ ...start, deltaPx: -70 }).leftWidth).toBe(210);
    expect(resolveBalanceDivider({ ...start, deltaPx: -500 }).leftWidth).toBe(PANEL_MIN_WIDTH);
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
    expect(resolveDockEdge({ dockWidth: 880, sidebarWidth: 280, innerPanelsWidth: 288 })).toBe(296);
  });

  it('handles the single-panel dock', () => {
    expect(resolveDockEdge({ dockWidth: 592, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(296);
  });

  it('clamps to the panel limits rather than following the dock past them', () => {
    expect(resolveDockEdge({ dockWidth: 400, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(
      PANEL_MIN_WIDTH,
    );
    expect(resolveDockEdge({ dockWidth: 4000, sidebarWidth: 280, innerPanelsWidth: 0 })).toBe(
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
      resolveDockEdge({
        dockWidth: dockWidthFor(sidebar, panelOuterWidth(soundboard)),
        sidebarWidth: sidebar,
        innerPanelsWidth: 0,
      }),
    ).toBe(soundboard);

    const chat = panelOuterWidth(330);
    expect(
      resolveDockEdge({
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
      for (const [sidebarWidth, innerPanelsWidth] of [[280, 0], [280 * 1.37, panelOuterWidth(400)], [72, 0]] as const) {
        const { min, max } = computeDockBounds({ sidebarWidth, innerPanelsWidth, outermostWidth: PANEL_DEFAULT_WIDTH });
        for (let px = toWindowPx(min, scale); px <= toWindowPx(max, scale); px++) {
          const outermostWidth = resolveDockEdge({ dockWidth: px / scale, sidebarWidth, innerPanelsWidth });
          expect(toWindowPx(computeDockBounds({ sidebarWidth, innerPanelsWidth, outermostWidth }).width, scale)).toBe(px);
        }
      }
    }
  });
});

describe('computeDockBounds', () => {
  it('sizes the dock from its panels, the inner one fixed at every width', () => {
    expect(computeDockBounds({ sidebarWidth: 280, innerPanelsWidth: 0, outermostWidth: 300 })).toEqual({
      width: 280 + 308 + 8,
      min: 280 + (PANEL_MIN_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
      max: 280 + (PANEL_MAX_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
    });
    const inner = panelOuterWidth(330);
    expect(computeDockBounds({ sidebarWidth: 280, innerPanelsWidth: inner, outermostWidth: 250 })).toEqual({
      width: 280 + inner + 258 + 8,
      min: 280 + inner + (PANEL_MIN_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
      max: 280 + inner + (PANEL_MAX_WIDTH + PANEL_GUTTER_PX) + PANEL_GUTTER_PX,
    });
  });

  // Budget one gutter fewer and the dock lands 8px short of its own contents,
  // squeezing the panels below the minimum the divider drag enforces.
  it('fits every panel at its minimum, with a gutter on each of the n+1 seams', () => {
    for (const n of [1, 2]) {
      const { min } = computeDockBounds({
        sidebarWidth: 280,
        innerPanelsWidth: (n - 1) * panelOuterWidth(PANEL_MIN_WIDTH),
        outermostWidth: PANEL_MIN_WIDTH,
      });
      expect(min).toBe(280 + n * PANEL_MIN_WIDTH + PANEL_GUTTER_PX * (n + 1));
    }
  });

  it('takes the outermost panel exactly to its limits at either end of the range', () => {
    const panels = { sidebarWidth: 280, innerPanelsWidth: panelOuterWidth(330) };
    const { min, max } = computeDockBounds({ ...panels, outermostWidth: 300 });
    expect(resolveDockEdge({ ...panels, dockWidth: min })).toBe(PANEL_MIN_WIDTH);
    expect(resolveDockEdge({ ...panels, dockWidth: max })).toBe(PANEL_MAX_WIDTH);
  });
});
