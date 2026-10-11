/**
 * Every overlay the shell renders, declared once. App builds one `OpenOverlays`
 * record of what is open, and the compact dock's width and the shell's key
 * reservation derive from it, so a new overlay is one row, not one per list.
 * Every open overlay reserves the keys: one that let F or `/` through would
 * toggle fill screen or grab chat focus behind itself.
 */

export type OverlayId =
  | 'settings'
  | 'about'
  | 'spaceSettings'
  | 'roomSettings'
  | 'createRoom'
  | 'spaceSetup'
  | 'folderBrowser'
  | 'screenPicker'
  | 'incomingOffer'
  | 'takeover'
  | 'userMenu'
  /** The control bar's chevron and reaction popovers: at most one is open. */
  | 'barMenu';

export type OpenOverlays = Readonly<Record<OverlayId, boolean>>;

// CSS px: the panel's own width plus `.backdrop--scrim`'s gutter on both sides.
// Mirrors styles.css; shellGeometry.css.test.ts pins the modal ones if a max-width moves.
const SCRIM_GUTTER_PX = 24;
const MODAL = 420 + 2 * SCRIM_GUTTER_PX;
const WIDE_MODAL = 780 + 2 * SCRIM_GUTTER_PX;
const ROOM_MODAL = 560 + 2 * SCRIM_GUTTER_PX;
/** The settings panel is 940px and goes full-bleed below a 900px viewport; this clears both. */
const SETTINGS = 960;

// Each overlay's OWN width: one flat number sized for Settings left every 420px
// dialog centered in half a screen of empty scrim, the dock lurching twice as far.
const DOCK_WIDTH: Record<OverlayId, number> = {
  settings: SETTINGS,
  about: SETTINGS,
  spaceSettings: SETTINGS,
  roomSettings: SETTINGS,
  folderBrowser: WIDE_MODAL,
  screenPicker: WIDE_MODAL,
  createRoom: ROOM_MODAL,
  spaceSetup: MODAL,
  takeover: MODAL,
  // A context menu clamps itself into the dock, and the control bar is hidden while docked.
  // A file offer arrives unasked, so it shrinks into the dock rather than move the window.
  incomingOffer: 0,
  userMenu: 0,
  barMenu: 0,
};

const IDS = Object.keys(DOCK_WIDTH) as OverlayId[];

/** CSS px the open overlays need from the compact dock: the widest one's, 0 when all fit. */
export function overlayDockWidth(open: OpenOverlays): number {
  let width = 0;
  for (const id of IDS) if (open[id]) width = Math.max(width, DOCK_WIDTH[id]);
  return width;
}

/** While true, Escape and the shell's bare keys (F, F11, `/`) belong to the open overlay. */
export function overlayReservesEscape(open: OpenOverlays): boolean {
  return IDS.some((id) => open[id]);
}
