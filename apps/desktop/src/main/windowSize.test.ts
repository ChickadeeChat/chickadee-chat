import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NORMAL_MIN_WIDTH, type WindowLayout } from '@chickadee/shared';
import {
  COMPACT_MAX_WIDTH,
  COMPACT_MIN_WIDTH,
  COMPACT_MIN_HEIGHT,
  MAX_WINDOW_LAYOUTS,
  NORMAL_MIN_HEIGHT,
  WINDOW_BACKGROUND,
  windowBackground,
  anchoredX,
  clampBoundsToWorkArea,
  clampCompactWidth,
  compactWidthFor,
  displaySignature,
  fitWindowSize,
  pickWorkArea,
  rememberLayout,
  resolveStartupBounds,
  selectLayout,
  toWindowPx,
} from './windowSize';

describe('anchoredX', () => {
  it('keeps x for a left sidebar and the right edge for a right one', () => {
    expect(anchoredX(100, 1105, 288, 'left')).toBe(100);
    expect(anchoredX(100, 1105, 288, 'right')).toBe(917);
    expect(anchoredX(917, 288, 1105, 'right')).toBe(100);
  });
});

describe('clampCompactWidth', () => {
  it('passes widths inside the dock range through (rounded)', () => {
    expect(clampCompactWidth(300)).toBe(300);
    expect(clampCompactWidth(300.6)).toBe(301);
  });

  it('clamps below the minimum dock width', () => {
    expect(clampCompactWidth(0)).toBe(COMPACT_MIN_WIDTH);
    expect(clampCompactWidth(-50)).toBe(COMPACT_MIN_WIDTH);
  });

  it('clamps above the sidebar width cap (the setResizable-less width guard)', () => {
    expect(clampCompactWidth(10_000)).toBe(COMPACT_MAX_WIDTH);
    expect(COMPACT_MAX_WIDTH).toBe(464); // SIDEBAR_MAX_WIDTH + 16
    expect(COMPACT_MIN_WIDTH).toBe(288); // SIDEBAR_BASE_WIDTH + 16
  });
});

describe('compactWidthFor', () => {
  it('is the sidebar card plus .app-body padding, clamped to the dock range', () => {
    expect(compactWidthFor(1)).toBe(288);
    expect(compactWidthFor(1.25)).toBe(356);
    expect(compactWidthFor(1000)).toBe(COMPACT_MAX_WIDTH);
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
  const NORMAL_MIN = [NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT] as const;
  const COMPACT_MIN = [COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT] as const;

  it('passes a valid rect through unchanged', () => {
    const r = { x: 300, y: 200, width: 1143, height: 720 };
    expect(resolveStartupBounds(r, displays, NORMAL_MIN, 1)).toEqual(r);
  });

  it('preserves NEGATIVE coordinates on a monitor left of the primary', () => {
    // The multi-monitor trap: an `x < 0 → invalid` check would silently break
    // every left/above arrangement.
    const r = { x: -1500, y: 120, width: 1143, height: 720 };
    expect(resolveStartupBounds(r, displays, NORMAL_MIN, 1)).toEqual(r);
  });

  it('returns null when there is nothing to restore', () => {
    expect(resolveStartupBounds(null, displays, NORMAL_MIN, 1)).toBeNull();
    expect(resolveStartupBounds(undefined, displays, NORMAL_MIN, 1)).toBeNull();
  });

  it('returns null when no displays were reported', () => {
    expect(resolveStartupBounds({ x: 0, y: 0, width: 800, height: 600 }, [], NORMAL_MIN, 1)).toBeNull();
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
      expect(resolveStartupBounds(bad, displays, NORMAL_MIN, 1)).toBeNull();
    }
  });

  it('clamps a rect stranded on a now-disconnected monitor onto the primary', () => {
    const stranded = { x: -1700, y: 200, width: 1143, height: 720 };
    // Only the primary is left.
    expect(resolveStartupBounds(stranded, [PRIMARY], NORMAL_MIN, 1)).toEqual({
      x: 0,
      y: 200,
      width: 1143,
      height: 720,
    });
  });

  it('applies compact minimums when starting docked', () => {
    const small = { x: 100, y: 100, width: 300, height: 400 };
    expect(resolveStartupBounds(small, displays, COMPACT_MIN, 1)).toEqual(small);
    // The same rect in full view is widened/heightened to the normal minimums.
    expect(resolveStartupBounds(small, displays, NORMAL_MIN, 1)).toEqual({
      x: 100,
      y: 100,
      width: NORMAL_MIN_WIDTH,
      height: NORMAL_MIN_HEIGHT,
    });
    expect(COMPACT_MIN_HEIGHT).toBeLessThan(NORMAL_MIN_HEIGHT);
  });

  it('scales the minimums with UI Scale, so the layout keeps its 760x520 canvas', () => {
    const small = { x: 100, y: 100, width: 800, height: 600 };
    expect(resolveStartupBounds(small, displays, NORMAL_MIN, 1.5)).toEqual({
      x: 100,
      y: 100,
      width: 1140,
      height: 780,
    });
  });
});

describe('toWindowPx', () => {
  it('multiplies CSS px by the UI Scale and rounds', () => {
    expect(toWindowPx(760, 1.5)).toBe(1140);
    expect(toWindowPx(280, 1.1)).toBe(308);
  });

  it('reads a broken scale as 1 rather than sizing the window to nothing', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(toWindowPx(760, bad)).toBe(760);
    }
  });
});

describe('fitWindowSize', () => {
  it('scales both axes', () => {
    expect(fitWindowSize(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, 1.2, PRIMARY)).toEqual({
      width: 912,
      height: 624,
    });
  });

  // A 768px-tall laptop at 150% cannot hold 780px: a window taller than the
  // screen would push the frameless title bar out of reach.
  it('caps each axis at the work area', () => {
    const laptop = { x: 0, y: 0, width: 1366, height: 728 };
    expect(fitWindowSize(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, 1.5, laptop)).toEqual({
      width: 1140,
      height: 728,
    });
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

  it('distinguishes arrangements: plugging a monitor in is a different key', () => {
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

describe('WINDOW_BACKGROUND', () => {
  const theme = readFileSync(join(__dirname, '../renderer/src/theme.css'), 'utf8');
  const bg = (rule: RegExp): string | undefined => rule.exec(theme)?.[1]?.trim();

  it("paints each theme's --bg before the renderer's first frame", () => {
    expect(WINDOW_BACKGROUND.light).toBe(bg(/\n:root \{[^}]*?--bg:\s*([^;]+);/));
    expect(WINDOW_BACKGROUND.dark).toBe(bg(/\n:root\[data-theme="dark"\][^{]*\{[^}]*?--bg:\s*([^;]+);/));
    expect(WINDOW_BACKGROUND.void).toBe(bg(/\n:root\[data-theme="void"\] \{[^}]*?--bg:\s*([^;]+);/));
  });

  it('paints System as the OS app mode', () => {
    expect(windowBackground('system', true)).toBe(WINDOW_BACKGROUND.dark);
    expect(windowBackground('system', false)).toBe(WINDOW_BACKGROUND.light);
    expect(windowBackground('light', true)).toBe(WINDOW_BACKGROUND.light);
    expect(windowBackground('void', false)).toBe(WINDOW_BACKGROUND.void);
  });
});
