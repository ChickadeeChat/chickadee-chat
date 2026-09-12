import { memo } from 'react';
import type { SoundboardKeybindDisplay } from '@chickadee/shared';
import { resolveSoundboardIcon } from '../../lib/soundboardIcons';
import type { SoundboardTile } from '../../lib/soundboardSections';
import type { SoundboardClipSource } from '../../lib/soundboardPlayer';
import { contrastInk } from '../../lib/userColors';

interface SoundboardTileButtonProps {
  tile: SoundboardTile;
  iconsEnabled: boolean;
  labelsEnabled: boolean;
  /** Which element the clip's trigger key takes over, if it has one. */
  keybindDisplay: SoundboardKeybindDisplay;
  /** A gate is currently refusing this clip, so the tile greys until it stops. */
  cooldown: boolean;
  /** This clip's bytes are actually in flight right now, as opposed to merely absent. */
  pending?: boolean;
  onTrigger: (source: SoundboardClipSource, clipId: string) => void;
}

/** One launchpad pad. Extracted from the panel body so the section/grid render
 *  stays readable — the accent, icon-fallback and disabled rules all live here.
 *
 *  Memoized because the cooldown countdown re-renders the PANEL several times a
 *  second while any window is open, and a grid can hold ~100 tiles. Every prop
 *  is a primitive except `tile` (identity-stable, built by the `sections` memo)
 *  and `onTrigger` (the panel passes the hook's own useCallback straight
 *  through). Keep both of those true or this memo silently stops paying. */
function SoundboardTileButtonImpl({
  tile,
  iconsEnabled,
  labelsEnabled,
  keybindDisplay,
  cooldown,
  pending = false,
  onTrigger,
}: SoundboardTileButtonProps): React.JSX.Element {
  const disabled = !tile.available || cooldown;
  // The key is a SUBSTITUTION for one element, never an addition: it takes the
  // slot the icon or the label would have occupied, so the tile keeps the
  // geometry the panel's --icons/--labels classes size it for.
  //
  // Still gated on that element being shown, even though App forces the chosen
  // one on (soundboardIconsShown/soundboardLabelsShown): the alternative is a
  // key rendered into a slot the grid isn't sized for, off a settings file that
  // predates the forcing or was hand-edited. The tile degrades to its normal
  // look instead.
  const keyInIcon = keybindDisplay === 'icon' && iconsEnabled && !!tile.keybind;
  const keyInLabel = keybindDisplay === 'label' && labelsEnabled && !!tile.keybind;
  // "Syncing" only when it actually is. A clip that was declined, skipped, or
  // has simply never been asked for is not on its way, and saying so for minutes
  // is what makes the feature read as broken rather than as busy.
  const title = !tile.available
    ? pending
      ? `${tile.name} — syncing…`
      : `${tile.name} — not available from this peer yet`
    : cooldown
      ? 'Cooling down'
      : keyInIcon || keyInLabel
        ? `${tile.name} — ${tile.keybind}`
        : tile.name;
  // resolveSoundboardIcon never returns undefined, so a peer on a newer build
  // naming an icon we don't have degrades to the fallback glyph instead of
  // crashing the whole panel.
  const Icon = iconsEnabled && !keyInIcon ? resolveSoundboardIcon(tile.icon) : null;

  // A tile showing only one of the two slots must centre it: the both-on grid
  // pins children to the top and bottom of a 56px box, so a peer tile with its
  // icon or its label suppressed would otherwise sit against one edge with the
  // rest void. Height is untouched — no new size case, just the centring the
  // compact modes already use.
  const solo = !iconsEnabled || !labelsEnabled;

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
      className={`soundboard-panel__tile${tile.available ? '' : ' soundboard-panel__tile--unavailable'}${cooldown ? ' soundboard-panel__tile--cooldown' : ''}${tile.color ? ' soundboard-panel__tile--colored' : ''}${solo ? ' soundboard-panel__tile--solo' : ''}`}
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
      {keyInIcon && <span className="soundboard-panel__tile-keybind">{tile.keybind}</span>}
      {labelsEnabled && (
        <span className={`soundboard-panel__tile-label${keyInLabel ? ' soundboard-panel__tile-label--keybind' : ''}`}>
          {keyInLabel ? tile.keybind : tile.name}
        </span>
      )}
    </button>
  );
}

export const SoundboardTileButton = memo(SoundboardTileButtonImpl);
