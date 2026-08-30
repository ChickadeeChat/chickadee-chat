import { useEffect, useState } from 'react';
import { GripVertical, Play, Shapes } from 'lucide-react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { playClip } from '../../lib/soundboardPlayer';
import type { ClipPositionBinding } from '../../lib/soundboardPositions';
import { KeybindRow } from '../KeybindRow';

interface ClipRowProps {
  clip: SoundboardLibraryClip;
  /** The trigger position this clip occupies + its key. Absent when the clip holds no position, which is the one case with nothing to bind. */
  binding?: ClipPositionBinding;
  onBindPositionKey: (position: number, key: string) => void;
  disabled: boolean;
  soundboardVolume: number;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  onEditIcon: (hash: string) => void;
  onEditColor: (hash: string) => void;
  onSetShared: (hash: string, shared: boolean) => void;
  /** Why activating is currently blocked (the active-clip cap), or null. Never blocks DEactivating. */
  blockedReason: string | null;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

export function ClipRow({
  clip,
  binding,
  onBindPositionKey,
  disabled,
  soundboardVolume,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  onSetShared,
  blockedReason,
  isDragging,
  isDragOver,
  onGripPointerDown,
}: ClipRowProps): React.JSX.Element {
  const [name, setName] = useState(clip.name);
  // Exact lookup, NOT resolveSoundboardIcon: here "no icon" must stay visually
  // distinct from "has an icon", so an unset clip gets the Shapes placeholder
  // rather than the popover's fallback glyph.
  const ClipIcon = clip.icon ? SOUNDBOARD_ICONS[clip.icon] : null;

  useEffect(() => {
    setName(clip.name);
  }, [clip.name]);

  function commitRename(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== clip.name) onRenameClip(clip.hash, trimmed);
    else setName(clip.name);
  }

  return (
    <div
      className={`mod-row soundboard-manager__clip-row${isDragging ? ' soundboard-manager__clip-row--dragging' : ''}${isDragOver ? ' soundboard-manager__clip-row--drop' : ''}`}
      data-soundboard-hash={clip.hash}
    >
      <span
        className={`soundboard-manager__grip${disabled ? ' soundboard-manager__grip--disabled' : ''}`}
        title="Drag to reorder or move to another category"
        aria-label={`Drag ${clip.name}`}
        onPointerDown={(e) => onGripPointerDown(clip.hash, e)}
      >
        <GripVertical size={14} />
      </span>
      {/* Left of the name, so the Preview/Remove cluster on the right stays put.
          A plain <button>: the grip's onPointerDown is on the grip alone and
          React events bubble UP, so clicking this can't start a drag. Clicking
          it also blurs the rename input below, firing its onBlur — an in-flight
          edit is committed, not lost. */}
      <button
        className={`icon-btn icon-btn--sm${ClipIcon ? '' : ' soundboard-manager__icon-btn--empty'}`}
        title={clip.icon ? `Icon: ${clip.icon.replace(/-/g, ' ')} (click to change)` : 'Choose an icon'}
        aria-label={`Choose an icon for ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditIcon(clip.hash)}
      >
        {ClipIcon ? <ClipIcon size={14} /> : <Shapes size={14} />}
      </button>
      <button
        type="button"
        className={`soundboard-manager__color-swatch${clip.color ? '' : ' soundboard-manager__color-swatch--empty'}`}
        style={clip.color ? { background: clip.color } : undefined}
        title={clip.color ? `Color: ${clip.color} (click to change)` : 'Choose a color'}
        aria-label={`Choose a color for ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditColor(clip.hash)}
      >
        {!clip.color && '+'}
      </button>
      <input
        className="input mod-row__label"
        value={name}
        disabled={disabled}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitRename}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <button
        className="icon-btn icon-btn--sm"
        title="Preview"
        aria-label={`Preview ${clip.name}`}
        disabled={disabled}
        onClick={() => void playClip(clip.hash, 'custom', soundboardVolume)}
      >
        <Play size={14} />
      </button>
      {/* Immediately left of the keybind, so activating visibly hands the clip
          the control next to it. A blocked activation keeps the reason on the
          button's title AND on the category's inline message — a disabled
          button alone is easy to hover past. */}
      <button
        className={`seg-btn ${clip.shared ? 'seg-btn--soundboard-active' : 'seg-btn--soundboard-inactive'}`}
        disabled={disabled || (!clip.shared && blockedReason !== null)}
        title={!clip.shared && blockedReason ? blockedReason : `${clip.shared ? 'Retract' : 'Share'} "${clip.name}"`}
        onClick={() => onSetShared(clip.hash, !clip.shared)}
      >
        {clip.shared ? 'Active' : 'Inactive'}
      </button>
      {/* The same KeybindRow the Keybindings tab uses, so a key can be set from
          whichever menu the user is already in — one value, two entry points,
          like customSignalingUrl. It edits the POSITION, not the clip: an
          inactive clip holds no position, so the control is absent rather than
          dead. */}
      {binding && (
        <div
          className="soundboard-manager__keybind"
          title={`Trigger key for position ${binding.position + 1}, which currently plays ${clip.name}. Reordering moves it.`}
        >
          <KeybindRow
            value={binding.key}
            onChange={(key) => onBindPositionKey(binding.position, key)}
            clearLabel={`Position ${binding.position + 1} keybind`}
            disabled={disabled}
          />
        </div>
      )}
      <button className="seg-btn" disabled={disabled} onClick={() => onRemoveClip(clip.hash)}>
        Remove
      </button>
    </div>
  );
}

