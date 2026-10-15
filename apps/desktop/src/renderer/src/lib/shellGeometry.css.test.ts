import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BAR_BUTTON_GAP,
  BAR_BUTTON_SIZE,
  CHAT_FONT_SIZES,
  CONTROL_BAR_HEIGHT,
  FILMSTRIP_HEIGHT,
  MIN_ROOM_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_GUTTER_PX,
  PANEL_MAX_WIDTH,
  SIDEBAR_BASE_WIDTH,
  TITLE_BAR_HEIGHT,
} from '@chickadee/shared';
import { panelFloor } from './sidePanels';
import { overlayDockWidth, type OpenOverlays, type OverlayId } from './overlays';

const read = (name: string): string => readFileSync(join(__dirname, '..', name), 'utf8');
const theme = read('theme.css');
const styles = read('styles.css');

const escape = (text: string): string => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');

/** The value of `prop` in the first rule whose selector is exactly `selector`. */
function decl(css: string, selector: string, prop: string): string {
  const rules = css.matchAll(new RegExp(`(?:^|\\n)\\s*${escape(selector)} \\{([^}]*)\\}`, 'g'));
  for (const [, body] of rules) {
    const m = new RegExp(`(?:^|\\s)${prop}:\\s*([^;]+);`).exec(body as string);
    if (m) return (m[1] as string).trim();
  }
  throw new Error(`${selector} { ${prop} } not found`);
}

const px = (value: string): number => Number(/^(\d+)px$/.exec(value)?.[1]);
const fallback = (value: string): number => Number(/,\s*(\d+)(?:px)?\)/.exec(value)?.[1]);
const only = (id: OverlayId): OpenOverlays => new Proxy({}, { get: (_, key) => key === id }) as OpenOverlays;
const scrimGutters = 2 * px(decl(theme, ':root', '--s-6'));
/** A `var(--token)` value resolved against :root. */
const token = (value: string): number => px(decl(theme, ':root', /var\((--[\w-]+)\)/.exec(value)?.[1] ?? ''));

describe('CSS literals the shell geometry mirrors', () => {
  it('the panel gutter is --s-2', () => expect(px(decl(theme, ':root', '--s-2'))).toBe(PANEL_GUTTER_PX));
  it('the bar button gap is --s-1', () => expect(px(decl(theme, ':root', '--s-1'))).toBe(BAR_BUTTON_GAP));
  it('the bar button size is --h-3', () => expect(px(decl(theme, ':root', '--h-3'))).toBe(BAR_BUTTON_SIZE));
  it('the control bar height', () => expect(px(decl(styles, '.control-bar', 'height'))).toBe(CONTROL_BAR_HEIGHT));
  it('the title bar height', () => expect(px(decl(styles, '.title-bar', 'height'))).toBe(TITLE_BAR_HEIGHT));
  it('the filmstrip floor', () => expect(px(decl(styles, '.filmstrip-frame', 'min-height'))).toBe(FILMSTRIP_HEIGHT));
  it('the pre-script sidebar width', () => expect(fallback(decl(styles, '.sidebar', 'width'))).toBe(SIDEBAR_BASE_WIDTH));
  it('the pre-script room floor', () => expect(fallback(decl(styles, '.room-column', 'min-width'))).toBe(MIN_ROOM_WIDTH));
  it('the pre-script panel width and bounds', () => {
    expect(fallback(decl(styles, '.side-panel', 'width'))).toBe(PANEL_DEFAULT_WIDTH);
    expect(fallback(decl(styles, '.side-panel', 'min-width'))).toBeCloseTo(panelFloor(14), 10);
    expect(fallback(decl(styles, '.side-panel', 'max-width'))).toBe(PANEL_MAX_WIDTH);
  });
  it('a plain modal overlay docks at the modal width plus both scrim gutters', () => {
    expect(overlayDockWidth(only('spaceSetup'))).toBe(px(decl(styles, '.modal-panel', 'max-width')) + scrimGutters);
  });
  it('a wide modal overlay docks at the wide width plus both scrim gutters', () => {
    expect(overlayDockWidth(only('folderBrowser'))).toBe(px(decl(styles, '.modal-panel--wide', 'max-width')) + scrimGutters);
  });
  it('the room modal overlay docks at its own width plus both scrim gutters', () => {
    expect(overlayDockWidth(only('createRoom'))).toBe(px(decl(styles, '.modal-panel--room', 'max-width')) + scrimGutters);
  });
  it('the pre-measure bar height', () => {
    expect(fallback(decl(styles, '.app--compact .sidebar__resize-handle', 'bottom'))).toBe(CONTROL_BAR_HEIGHT);
    expect(fallback(decl(styles, '.app--compact.app--bar-top .sidebar__resize-handle', 'top'))).toBe(CONTROL_BAR_HEIGHT);
  });
  // 72px tiles left the 14px floor 8px under a breakpoint, and it snapped to another column on the first short drag.
  it.each(CHAT_FONT_SIZES)('the soundboard panel floor at %ipx chat text sits clear of a grid breakpoint', (size) => {
    const tile = Number(/minmax\(min\((\d+)px/.exec(decl(styles, '.soundboard-panel__grid--full', 'grid-template-columns'))?.[1]);
    const gap = token(decl(styles, '.soundboard-panel__grid', 'gap'));
    const insets = 2 * token(decl(styles, '.soundboard-panel', 'padding'));
    const floor = panelFloor(size);
    const columns = Math.floor((floor - insets + gap) / (tile + gap));
    const nextBreakpoint = (columns + 1) * (tile + gap) - gap + insets;
    expect(nextBreakpoint - floor).toBeGreaterThan(8);
  });
  it('the scrim padding is the gutter overlays reserve', () => expect(decl(styles, '.backdrop--scrim', 'padding')).toBe('var(--s-6)'));
});
