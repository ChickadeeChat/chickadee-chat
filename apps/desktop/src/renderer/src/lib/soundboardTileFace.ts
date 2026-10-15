import type { SoundboardKeybindDisplay } from '@chickadee/shared';
import type { SoundboardSection, SoundboardTile } from './soundboardSections';

export interface TileDisplay {
  /** Panel-wide, after useSoundboardTileSlots' keybind forcing. */
  icons: boolean;
  labels: boolean;
  keybindDisplay: SoundboardKeybindDisplay;
  /** `soundboardShowPeerIcons`. */
  peerIcons: boolean;
  /** `soundboardShowPeerLabels`. */
  peerLabels: boolean;
}

/** Column floor / tile height in px: pads 38/38, labels 68/38, full 68/56. */
export type TileGrid = 'pads' | 'labels' | 'full';

export interface TileFace {
  icon: 'glyph' | 'key' | null;
  label: 'name' | 'key' | null;
}

/** Only a peer's tile can have a slot hidden; presets and your own keep theirs. */
export const peerSlotShown = (tile: SoundboardTile, shown: boolean): boolean => shown || !tile.peerOwned;

/**
 * Whether this section drops its icon slot.
 *
 * An owner with no icon on any clip would render a wall of identical fallback
 * glyphs over the names that identify the clips, so they get the compact
 * label-only tile instead, per section since one peer's blank library says
 * nothing about the next one's. Two things outrank that, because both LOSE
 * information: hidden labels (an empty pad is worse than a repeated glyph) and
 * the trigger key riding the icon slot.
 */
function dropsIcons(section: SoundboardSection, d: TileDisplay): boolean {
  // Search Results is owned by nobody, so neither reason applies and its height never changes while typing.
  if (section.hideKey === undefined) return false;
  const peerSection = section.tiles.every((tile) => tile.peerOwned);
  if (peerSection && !d.peerIcons) return true;
  if ((peerSection && !d.peerLabels) || d.keybindDisplay === 'icon') return false;
  return !section.tiles.some((tile) => tile.icon !== undefined);
}

export function sectionGrid(section: SoundboardSection, d: TileDisplay): TileGrid {
  if (!d.labels) return 'pads';
  if (!d.icons) return 'labels';
  return dropsIcons(section, d) ? 'labels' : 'full';
}

/** A trigger key takes the place of the glyph or name, never a third element, so it only ever fills an open slot. */
export function tileFace(tile: SoundboardTile, grid: TileGrid, d: TileDisplay): TileFace {
  const iconOpen = (grid === 'full' || (grid === 'pads' && d.icons)) && peerSlotShown(tile, d.peerIcons);
  const labelOpen = grid !== 'pads' && peerSlotShown(tile, d.peerLabels);
  const keyIn = (slot: SoundboardKeybindDisplay): boolean => d.keybindDisplay === slot && !!tile.keybind;
  return {
    icon: iconOpen ? (keyIn('icon') ? 'key' : 'glyph') : null,
    label: labelOpen ? (keyIn('label') ? 'key' : 'name') : null,
  };
}
