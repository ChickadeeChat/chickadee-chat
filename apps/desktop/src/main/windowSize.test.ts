import { describe, expect, it } from 'vitest';
import type { WindowLayout } from '@chickadee/shared';
import {
  COMPACT_MAX_WIDTH,
  COMPACT_MIN_WIDTH,
  COMPACT_MIN_HEIGHT,
  MAX_WINDOW_LAYOUTS,
  NORMAL_MIN_HEIGHT,
  NORMAL_MIN_WIDTH,
  clampBoundsToWorkArea,
  clampCompactWidth,
  compactWidthBounds,
  displaySignature,
  fullViewMinWidth,
  pickWorkArea,
  planPanelResize,
  rememberLayout,
  resolveStartupBounds,
  selectLayout,
} from './windowSize';
import { PANEL_GUTTER_PX, PANEL_MIN_WIDTH } from '@chickadee/shared';

describe('clampCompactWidth', () => {
  it('passes widths inside the dock range through (rounded)', () => {
    expect(clampCompactWidth(300)).toBe(300);
    expect(clampCompactWidth(300.6)).toBe(301);
  });

  it('clamps below the minimum dock width', () => {
    expect(clampCompactWidth(0)).toBe(COMPACT_MIN_WIDTH);
    expect(clampCompactWidth(-50)).toBe(COMPACT_MIN_WIDTH);
  });

  it('clamps above the 200% dock cap (the setResizable-less width guard)', () => {
    expect(clampCompactWidth(10_000)).toBe(COMPACT_MAX_WIDTH);
    expect(COMPACT_MAX_WIDTH).toBe(COMPACT_MIN_WIDTH * 2);
  });
});

describe('compactWidthBounds', () => {
  it('reproduces the sidebar-only dock bounds at zero panels', () => {
    expect(compactWidthBounds(0)).toEqual({ min: COMPACT_MIN_WIDTH, max: COMPACT_MAX_WIDTH });
  });

  // Budgeted from each panel's OWN limits so every panel can independently reach
  // its minimum. A floor derived from the DEFAULT width bottomed the dock out
  // while both panels were still above their minimum, at which point shrinking
  // one could only be paid for by growing the other.
  it('budgets one panel from its own min/max, not its default width', () => {
    expect(compactWidthBounds(1)).toEqual({ min: 280 + 222 + 12, max: 560 + 572 + 12 });
  });

  it('widens by the same per-panel budget for a second panel', () => {
    expect(compactWidthBounds(2)).toEqual({ min: 280 + 444 + 12, max: 560 + 1144 + 12 });
  });

  // The dock floor must fit the sidebar, every panel at its minimum, AND a
  // gutter on each of the n+1 seams. Budget only n gutters and the dock lands
  // 12px short of its own contents, quietly squeezing the panels below their
  // minimum — which is what made one panel only shrinkable by growing the other.
  it('leaves room for every panel to sit at its minimum, gutters included', () => {
    const sidebar = 280;
    for (const n of [1, 2]) {
      expect(compactWidthBounds(n).min).toBe(
        sidebar + n * PANEL_MIN_WIDTH + PANEL_GUTTER_PX * (n + 1),
      );
    }
  });

  it('treats garbage panel counts as zero rather than producing a negative floor', () => {
    expect(compactWidthBounds(-3)).toEqual(compactWidthBounds(0));
    expect(compactWidthBounds(Number.NaN)).toEqual(compactWidthBounds(0));
  });
});

describe('clampCompactWidth with side panels', () => {
  it('passes widths inside the one-panel range through (rounded)', () => {
    expect(clampCompactWidth(600, 1)).toBe(600);
    expect(clampCompactWidth(600.6, 1)).toBe(601);
  });

  it('clamps to the one-panel bounds', () => {
    expect(clampCompactWidth(0, 1)).toBe(compactWidthBounds(1).min);
    expect(clampCompactWidth(300, 1)).toBe(compactWidthBounds(1).min);
    expect(clampCompactWidth(10_000, 1)).toBe(compactWidthBounds(1).max);
  });

  it('clamps to the two-panel bounds', () => {
    expect(clampCompactWidth(0, 2)).toBe(compactWidthBounds(2).min);
    expect(clampCompactWidth(10_000, 2)).toBe(compactWidthBounds(2).max);
  });

  // A width legal for two panels is BELOW the floor for two and above the cap
  // for none — the count is what decides, never the width alone.
  it('reads the same width differently depending on the panel count', () => {
    expect(clampCompactWidth(600, 0)).toBe(COMPACT_MAX_WIDTH); // over the cap
    expect(clampCompactWidth(600, 1)).toBe(600); // comfortably inside
    expect(clampCompactWidth(600, 2)).toBe(compactWidthBounds(2).min); // under the floor
  });
});

describe('fullViewMinWidth', () => {
  it('is the plain minimum with no panels open', () => {
    expect(fullViewMinWidth(0)).toBe(NORMAL_MIN_WIDTH);
  });

  // Budgeted from PANEL_MIN_WIDTH, never the panel's current width: two panels
  // at the 2.0 scale would otherwise hand the user a floor they can't drag back
  // from.
  it('adds the MINIMUM width of each panel plus its gutter', () => {
    expect(fullViewMinWidth(1)).toBe(NORMAL_MIN_WIDTH + PANEL_MIN_WIDTH + PANEL_GUTTER_PX);
    expect(fullViewMinWidth(2)).toBe(NORMAL_MIN_WIDTH + 2 * (PANEL_MIN_WIDTH + PANEL_GUTTER_PX));
    expect(fullViewMinWidth(2)).toBeLessThan(1300);
  });
});

describe('planPanelResize', () => {
  const WORK = { x: 0, y: 0, width: 1920, height: 1040 };
  const WIN = { x: 100, y: 100, width: 1100, height: 720 };

  it('grows by the requested delta and reports it as applied', () => {
    const r = planPanelResize(WIN, WORK, 292, NORMAL_MIN_WIDTH);
    expect(r.bounds.width).toBe(1392);
    expect(r.applied).toBe(292);
    expect(r.bounds.x).toBe(100); // still fits, no shift
  });

  it('shrinks back to the starting width when the panel closes', () => {
    const opened = planPanelResize(WIN, WORK, 292, NORMAL_MIN_WIDTH);
    const closed = planPanelResize(opened.bounds, WORK, -292, NORMAL_MIN_WIDTH);
    expect(closed.bounds.width).toBe(WIN.width);
    expect(closed.applied).toBe(-292);
  });

  it('leaves height and y untouched — this only ever moves width', () => {
    const r = planPanelResize(WIN, WORK, 292, NORMAL_MIN_WIDTH);
    expect(r.bounds.height).toBe(WIN.height);
    expect(r.bounds.y).toBe(WIN.y);
  });

  it('shifts left rather than growing off the right edge of the work area', () => {
    const atEdge = { x: 800, y: 0, width: 1100, height: 720 };
    const r = planPanelResize(atEdge, WORK, 292, NORMAL_MIN_WIDTH);
    expect(r.bounds.width).toBe(1392);
    expect(r.bounds.x).toBe(1920 - 1392);
    expect(r.bounds.x + r.bounds.width).toBeLessThanOrEqual(WORK.x + WORK.width);
  });

  // `applied` is returned rather than assumed so the caller can report what
  // actually happened instead of trusting the request stuck.
  it('reports the CLAMPED growth when the work area is too narrow', () => {
    const small = { x: 0, y: 0, width: 1200, height: 800 };
    const opened = planPanelResize(WIN, small, 292, NORMAL_MIN_WIDTH);
    expect(opened.bounds.width).toBe(1200);
    expect(opened.applied).toBe(100);
  });

  it('never shrinks below the given minimum width', () => {
    const narrow = { x: 0, y: 0, width: 800, height: 720 };
    const r = planPanelResize(narrow, WORK, -292, NORMAL_MIN_WIDTH);
    expect(r.bounds.width).toBe(NORMAL_MIN_WIDTH);
  });

  it('is a no-op for a zero delta', () => {
    const r = planPanelResize(WIN, WORK, 0, NORMAL_MIN_WIDTH);
    expect(r.bounds).toEqual(WIN);
    expect(r.applied).toBe(0);
  });

  it('keeps a window on a monitor arranged left of the primary (negative x)', () => {
    const left = { x: -1920, y: 0, width: 1920, height: 1040 };
    const win = { x: -1000, y: 50, width: 1100, height: 720 };
    const r = planPanelResize(win, left, 292, NORMAL_MIN_WIDTH);
    expect(r.bounds.width).toBe(1392);
    expect(r.bounds.x).toBeLessThan(0);
    expect(r.bounds.x).toBeGreaterThanOrEqual(left.x);
  });
});

// A plausible Windows arrangement: 1920x1080 primary (taskbar eats 40px) with a
// second monitor to its LEFT, which is why that one's x is negative.
const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT_MONITOR = { x: -1920, y: 0, width: 1920, height: 1040 };

describe('pickWorkArea', () => {
  it('picks the work area the rect overlaps most', () => {
    const mostlyLeft = { x: -1800, y: 100, width: 800, height: 600 };
    expect(pickWorkArea(mostlyLeft, [PRIMARY, LEFT_MONITOR])).toBe(LEFT_MONITOR);
    const mostlyPrimary = { x: 200, y: 100, width: 800, height: 600 };
    expect(pickWorkArea(mostlyPrimary, [PRIMARY, LEFT_MONITOR])).toBe(PRIMARY);
  });

  it('falls back to the first (primary) area when the rect overlaps nothing', () => {
    const orphaned = { x: 5000, y: 5000, width: 800, height: 600 };
    expect(pickWorkArea(orphaned, [PRIMARY, LEFT_MONITOR])).toBe(PRIMARY);
  });

  it('handles a single display', () => {
    expect(pickWorkArea({ x: 10, y: 10, width: 100, height: 100 }, [PRIMARY])).toBe(PRIMARY);
  });
});

describe('clampBoundsToWorkArea', () => {
  const fit = (r: { x: number; y: number; width: number; height: number }) =>
    clampBoundsToWorkArea(r, PRIMARY, NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT);

  it('leaves a rect that already fits untouched', () => {
    const r = { x: 200, y: 150, width: 1143, height: 720 };
    expect(fit(r)).toEqual(r);
  });

  it('shrinks a rect larger than the work area', () => {
    expect(fit({ x: 0, y: 0, width: 4000, height: 3000 })).toEqual({
      x: 0,
      y: 0,
      width: PRIMARY.width,
      height: PRIMARY.height,
    });
  });

  it('slides a rect hanging off the right/bottom edge back inside', () => {
    expect(fit({ x: 1800, y: 1000, width: 1143, height: 720 })).toEqual({
      x: PRIMARY.width - 1143,
      y: PRIMARY.height - 720,
      width: 1143,
      height: 720,
    });
  });

  it('keeps the title bar grabbable: the rect always ends up fully inside', () => {
    for (const r of [
      { x: -5000, y: -5000, width: 1000, height: 700 },
      { x: 9999, y: 9999, width: 1000, height: 700 },
      { x: -300, y: -80, width: 1143, height: 720 },
    ]) {
      const c = fit(r);
      expect(c.x).toBeGreaterThanOrEqual(PRIMARY.x);
      expect(c.y).toBeGreaterThanOrEqual(PRIMARY.y);
      expect(c.x + c.width).toBeLessThanOrEqual(PRIMARY.x + PRIMARY.width);
      expect(c.y + c.height).toBeLessThanOrEqual(PRIMARY.y + PRIMARY.height);
    }
  });

  it('enforces the minimum size', () => {
    expect(fit({ x: 100, y: 100, width: 10, height: 10 })).toEqual({
      x: 100,
      y: 100,
      width: NORMAL_MIN_WIDTH,
      height: NORMAL_MIN_HEIGHT,
    });
  });

  it('pins to the work-area origin when the minimum exceeds a tiny display', () => {
    const tiny = { x: 50, y: 50, width: 400, height: 300 };
    expect(clampBoundsToWorkArea({ x: 200, y: 200, width: 900, height: 800 }, tiny, NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT)).toEqual({
      x: 50,
      y: 50,
      width: NORMAL_MIN_WIDTH,
      height: NORMAL_MIN_HEIGHT,
    });
  });

  it('rounds fractional bounds (fractional DPI scaling)', () => {
    expect(fit({ x: 100.4, y: 100.6, width: 1000.5, height: 700.4 })).toEqual({
      x: 100,
      y: 101,
      width: 1001,
      height: 700,
    });
  });
});

describe('resolveStartupBounds', () => {
  const displays = [PRIMARY, LEFT_MONITOR];

  it('passes a valid rect through unchanged', () => {
    const r = { x: 300, y: 200, width: 1143, height: 720 };
    expect(resolveStartupBounds(r, displays, false)).toEqual(r);
  });

  it('preserves NEGATIVE coordinates on a monitor left of the primary', () => {
    // The multi-monitor trap: an `x < 0 → invalid` check would silently break
    // every left/above arrangement.
    const r = { x: -1500, y: 120, width: 1143, height: 720 };
    expect(resolveStartupBounds(r, displays, false)).toEqual(r);
  });

  it('returns null when there is nothing to restore', () => {
    expect(resolveStartupBounds(null, displays, false)).toBeNull();
    expect(resolveStartupBounds(undefined, displays, false)).toBeNull();
  });

  it('returns null when no displays were reported', () => {
    expect(resolveStartupBounds({ x: 0, y: 0, width: 800, height: 600 }, [], false)).toBeNull();
  });

  it('rejects broken persisted values rather than restoring garbage', () => {
    for (const bad of [
      { x: Number.NaN, y: 0, width: 800, height: 600 },
      { x: 0, y: Number.POSITIVE_INFINITY, width: 800, height: 600 },
      { x: 0, y: 0, width: 0, height: 600 },
      { x: 0, y: 0, width: 800, height: -100 },
      { x: 0, y: 0, width: 800 } as never,
      'nonsense' as never,
    ]) {
      expect(resolveStartupBounds(bad, displays, false)).toBeNull();
    }
  });

  it('clamps a rect stranded on a now-disconnected monitor onto the primary', () => {
    const stranded = { x: -1700, y: 200, width: 1143, height: 720 };
    // Only the primary is left.
    expect(resolveStartupBounds(stranded, [PRIMARY], false)).toEqual({
      x: 0,
      y: 200,
      width: 1143,
      height: 720,
    });
  });

  it('applies compact minimums when starting docked', () => {
    const small = { x: 100, y: 100, width: 300, height: 400 };
    expect(resolveStartupBounds(small, displays, true)).toEqual(small);
    // The same rect in full view is widened/heightened to the normal minimums.
    expect(resolveStartupBounds(small, displays, false)).toEqual({
      x: 100,
      y: 100,
      width: NORMAL_MIN_WIDTH,
      height: NORMAL_MIN_HEIGHT,
    });
    expect(COMPACT_MIN_HEIGHT).toBeLessThan(NORMAL_MIN_HEIGHT);
  });
});

const laptopOnly = [{ workArea: PRIMARY, scaleFactor: 1 }];
const docked = [
  { workArea: PRIMARY, scaleFactor: 1 },
  { workArea: LEFT_MONITOR, scaleFactor: 1.5 },
];

describe('displaySignature', () => {
  it('is stable for the same arrangement', () => {
    expect(displaySignature(docked)).toBe(displaySignature([...docked]));
  });

  it('ignores getAllDisplays() ordering', () => {
    expect(displaySignature([...docked].reverse())).toBe(displaySignature(docked));
  });

  it('distinguishes arrangements — plugging a monitor in is a different key', () => {
    expect(displaySignature(laptopOnly)).not.toBe(displaySignature(docked));
  });

  it('treats a resolution change as a different arrangement', () => {
    const lowRes = [{ workArea: { x: 0, y: 0, width: 1280, height: 680 }, scaleFactor: 1 }];
    expect(displaySignature(lowRes)).not.toBe(displaySignature(laptopOnly));
  });

  it('treats a DPI change as a different arrangement', () => {
    const scaled = [{ workArea: PRIMARY, scaleFactor: 1.25 }];
    expect(displaySignature(scaled)).not.toBe(displaySignature(laptopOnly));
  });
});

const layoutA: WindowLayout = { bounds: { x: 10, y: 20, width: 800, height: 600 }, maximized: false };
const layoutB: WindowLayout = { bounds: { x: 90, y: 90, width: 1200, height: 700 }, maximized: true };

describe('selectLayout', () => {
  const fallback = { bounds: { x: 1, y: 2, width: 300, height: 400 }, maximized: false };

  it('returns this arrangement’s own remembered layout', () => {
    expect(selectLayout({ home: layoutA, office: layoutB }, 'office', fallback)).toBe(layoutB);
  });

  it('falls back to the most recent layout for an arrangement never seen before', () => {
    expect(selectLayout({ home: layoutA }, 'hotel-tv', fallback)).toBe(fallback);
  });

  it('falls back when there are no stored layouts at all', () => {
    expect(selectLayout({}, 'home', fallback)).toBe(fallback);
    expect(selectLayout(null, 'home', fallback)).toBe(fallback);
    expect(selectLayout(undefined, 'home', fallback)).toBe(fallback);
  });

  it('falls back rather than returning a garbage persisted entry', () => {
    expect(selectLayout({ home: 'corrupt' as never }, 'home', fallback)).toBe(fallback);
  });

  it('tolerates a null fallback rect (nothing remembered yet)', () => {
    const empty = { bounds: null, maximized: false };
    expect(selectLayout({}, 'home', empty).bounds).toBeNull();
  });
});

describe('rememberLayout', () => {
  it('adds a new arrangement', () => {
    expect(rememberLayout({}, 'home', layoutA)).toEqual({ home: layoutA });
  });

  it('overwrites the entry for an arrangement already known', () => {
    expect(rememberLayout({ home: layoutA }, 'home', layoutB)).toEqual({ home: layoutB });
  });

  it('keeps other arrangements untouched', () => {
    const next = rememberLayout({ home: layoutA, office: layoutB }, 'home', layoutB);
    expect(next['office']).toBe(layoutB);
    expect(Object.keys(next)).toHaveLength(2);
  });

  it('moves the touched arrangement to the most-recent end', () => {
    const next = rememberLayout({ a: layoutA, b: layoutA, c: layoutA }, 'a', layoutB);
    expect(Object.keys(next)).toEqual(['b', 'c', 'a']);
  });

  it('evicts the least recently used once past the cap', () => {
    let layouts: Record<string, WindowLayout> = {};
    for (let i = 0; i < MAX_WINDOW_LAYOUTS + 3; i++) {
      layouts = rememberLayout(layouts, `arrangement-${i}`, layoutA);
    }
    const keys = Object.keys(layouts);
    expect(keys).toHaveLength(MAX_WINDOW_LAYOUTS);
    expect(keys[0]).toBe('arrangement-3'); // 0..2 evicted
    expect(keys.at(-1)).toBe(`arrangement-${MAX_WINDOW_LAYOUTS + 2}`);
  });

  it('re-touching an old arrangement saves it from eviction', () => {
    let layouts: Record<string, WindowLayout> = {};
    for (let i = 0; i < MAX_WINDOW_LAYOUTS; i++) {
      layouts = rememberLayout(layouts, `arrangement-${i}`, layoutA);
    }
    layouts = rememberLayout(layouts, 'arrangement-0', layoutB); // back at the old desk
    layouts = rememberLayout(layouts, 'brand-new', layoutA); // forces one eviction
    expect(layouts['arrangement-0']).toBe(layoutB);
    expect(layouts['arrangement-1']).toBeUndefined();
  });

  it('does not mutate the input', () => {
    const before = { home: layoutA };
    rememberLayout(before, 'office', layoutB);
    expect(before).toEqual({ home: layoutA });
  });

  it('tolerates a missing/garbage persisted map', () => {
    expect(rememberLayout(null, 'home', layoutA)).toEqual({ home: layoutA });
    expect(rememberLayout(undefined, 'home', layoutA)).toEqual({ home: layoutA });
  });
});
