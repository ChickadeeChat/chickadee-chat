import { describe, expect, it } from 'vitest';
import { overlayDockWidth, overlayReservesEscape, type OpenOverlays, type OverlayId } from './overlays';

const NONE: OpenOverlays = {
  settings: false,
  about: false,
  spaceSettings: false,
  roomSettings: false,
  createRoom: false,
  spaceSetup: false,
  folderBrowser: false,
  screenPicker: false,
  incomingOffer: false,
  takeover: false,
  userMenu: false,
  barMenu: false,
};

function only(...ids: OverlayId[]): OpenOverlays {
  return { ...NONE, ...Object.fromEntries(ids.map((id) => [id, true])) };
}

describe('overlayDockWidth', () => {
  it('is 0 with nothing open', () => {
    expect(overlayDockWidth(NONE)).toBe(0);
  });

  it.each([
    ['settings', 960],
    ['about', 960],
    ['spaceSettings', 960],
    ['roomSettings', 960],
    ['folderBrowser', 828],
    ['createRoom', 468],
    ['spaceSetup', 468],
    ['screenPicker', 828],
    ['incomingOffer', 468],
    ['takeover', 468],
    ['userMenu', 0],
    ['barMenu', 0],
  ] as const)('%s needs %i px', (id, width) => {
    expect(overlayDockWidth(only(id))).toBe(width);
  });

  it('a prompt over Settings keeps Settings width', () => {
    expect(overlayDockWidth(only('takeover', 'settings'))).toBe(960);
  });
});

describe('overlayReservesEscape', () => {
  it('is false with nothing open', () => {
    expect(overlayReservesEscape(NONE)).toBe(false);
  });

  it.each([
    ['settings', true],
    ['about', true],
    ['spaceSettings', true],
    ['roomSettings', true],
    ['folderBrowser', true],
    ['createRoom', true],
    ['spaceSetup', true],
    ['screenPicker', true],
    ['incomingOffer', true],
    ['takeover', true],
    ['userMenu', false],
    ['barMenu', true],
  ] as const)('%s reserves Escape: %s', (id, reserved) => {
    expect(overlayReservesEscape(only(id))).toBe(reserved);
  });
});
