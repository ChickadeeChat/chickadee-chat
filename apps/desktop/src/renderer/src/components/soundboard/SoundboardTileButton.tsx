import { memo } from 'react';
import { resolveSoundboardIcon } from '../../lib/soundboardIcons';
import type { ClipAvailability, SoundboardTile } from '../../lib/soundboardSections';
import type { SoundboardClipSource } from '../../lib/soundboardPlayer';
import type { TileFace } from '../../lib/soundboardTileFace';
import { contrastInk } from '../../lib/userColors';

interface SoundboardTileButtonProps {
  tile: SoundboardTile;
  iconSlot: TileFace['icon'];
  labelSlot: TileFace['label'];
  availability: ClipAvailability;
  /** A gate is currently refusing this clip, so the tile greys until it stops. */
  cooldown: boolean;
  onTrigger: (source: SoundboardClipSource, clipId: string) => void;
}

/** One launchpad pad. Extracted from the panel body so the section/grid render
 *  stays readable — the accent, icon-fallback and disabled rules all live here.
 *
 *  Memoized because the panel re-renders on every sync step and every rest, and
 *  a grid can hold ~100 tiles. Every prop is a primitive except `tile`
 *  (identity-stable: availability lives outside it, so sync progress never
 *  rebuilds it) and `onTrigger` (the hook's own useCallback). Keep both true or
 *  this memo silently stops paying. */
function SoundboardTileButtonImpl({
  tile,
  iconSlot,
  labelSlot,
  availability,
  cooldown,
  onTrigger,
}: SoundboardTileButtonProps): React.JSX.Element {
  const available = availability === 'ready';
  const disabled = !available || cooldown;
  const keyed = iconSlot === 'key' || labelSlot === 'key';
  // "Syncing" only when it actually is. A clip that was declined, skipped, or
  // has simply never been asked for is not on its way, and saying so for minutes
  // is what makes the feature read as broken rather than as busy.
  const title = !available
    ? availability === 'syncing'
      ? `${tile.name} — syncing…`
      : `${tile.name} — not available from this peer yet`
    : cooldown
      ? 'Cooling down'
      : keyed
        ? `${tile.name} — ${tile.keybind}`
        : tile.name;
  // resolveSoundboardIcon never returns undefined, so a peer on a newer build
  // naming an icon we don't have degrades to the fallback glyph instead of
  // crashing the whole panel.
  const Icon = iconSlot === 'glyph' ? resolveSoundboardIcon(tile.icon) : null;

  // The full grid pins children to the top and bottom of a 56px box, so a tile
  // left with one slot would sit against one edge; centre it, height unchanged.
  const solo = iconSlot === null || labelSlot === null;

  const style: React.CSSProperties = {};
  if (tile.accent) {
    (style as Record<string, string>)['--sb-accent'] = tile.accent;
  }
  if (tile.color) {
    (style as Record<string, string>)['--sb-btn-color'] = tile.color;
    (style as Record<string, string>)['--sb-btn-ink'] = contrastInk(tile.color);
  }

  return (
    <button
      className={`soundboard-panel__tile${available ? '' : ' soundboard-panel__tile--unavailable'}${cooldown ? ' soundboard-panel__tile--cooldown' : ''}${tile.color ? ' soundboard-panel__tile--colored' : ''}${solo ? ' soundboard-panel__tile--solo' : ''}`}
      // Whose sound this is, as a colour (outline/highlight ring), plus the
      // optional custom surface fill its OWNER picked — synced, so a clip looks
      // the same on every screen.
      style={Object.keys(style).length > 0 ? style : undefined}
      title={title}
      disabled={disabled}
      onClick={() => onTrigger(tile.source, tile.clipId)}
    >
      {/* 16 matches ControlBar's ControlButton exactly — a tile and a
          Mute/Deafen button read as the same control family. */}
      {Icon && <Icon size={16} aria-hidden="true" />}
      {iconSlot === 'key' && <span className="soundboard-panel__tile-keybind">{tile.keybind}</span>}
      {labelSlot !== null && (
        <span className={`soundboard-panel__tile-label${labelSlot === 'key' ? ' soundboard-panel__tile-label--keybind' : ''}`}>
          {labelSlot === 'key' ? tile.keybind : tile.name}
        </span>
      )}
    </button>
  );
}

export const SoundboardTileButton = memo(SoundboardTileButtonImpl);
