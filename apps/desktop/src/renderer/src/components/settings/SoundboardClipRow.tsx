import { useEffect, useState, useSyncExternalStore } from 'react';
import { GripVertical, Play, Scissors, Shapes, Square, X } from 'lucide-react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_SOUNDBOARD_CLIP_NAME_LEN } from '@chickadee/shared';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { playClip, previewingClipId, stopClipPreview, subscribeClipPreview } from '../../lib/soundboardPlayer';

interface ClipRowProps {
  clip: SoundboardLibraryClip;
  disabled: boolean;
  soundboardVolume: number;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  onEditIcon: (hash: string) => void;
  onEditColor: (hash: string) => void;
  onEditTrim: (hash: string) => void;
  onSetShared: (hash: string, shared: boolean) => void;
  /** Why activating is currently blocked (the active-clip cap), or null. Never blocks DEactivating. */
  blockedReason: string | null;
  showColor: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
}

export function ClipRow({
  clip,
  disabled,
  soundboardVolume,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  onEditTrim,
  onSetShared,
  blockedReason,
  showColor,
  isDragging,
  isDragOver,
  onGripPointerDown,
}: ClipRowProps): React.JSX.Element {
  const [name, setName] = useState(clip.name);
  // Exact lookup, NOT resolveSoundboardIcon: here "no icon" must stay visually
  // distinct from "has an icon", so an unset clip gets the Shapes placeholder
  // rather than the panel's fallback glyph.
  const ClipIcon = clip.icon ? SOUNDBOARD_ICONS[clip.icon] : null;
  // A boolean snapshot, so a preview starting or ending re-renders only the rows it touches.
  const previewing = useSyncExternalStore(subscribeClipPreview, () => previewingClipId() === clip.hash);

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
        title="Drag to reorder or move to another group"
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
      {showColor && (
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
      )}
      {/* Dimmed while untrimmed, the same unset-vs-set cue as the icon button. */}
      <button
        className={`icon-btn icon-btn--sm${clip.trim ? '' : ' soundboard-manager__icon-btn--empty'}`}
        title={
          clip.trim
            ? `Trimmed to ${(clip.durationMs / 1000).toFixed(1)} s of ${(clip.trim.original.durationMs / 1000).toFixed(1)} s (click to change)`
            : `Trim (${(clip.durationMs / 1000).toFixed(1)} s)`
        }
        aria-label={`Trim ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditTrim(clip.hash)}
      >
        <Scissors size={14} />
      </button>
      {/* An <input> scrolls rather than ellipsising, so the title is the only
          way to read a name longer than this column at rest. */}
      <input
        className="input mod-row__label"
        value={name}
        title={clip.name}
        disabled={disabled}
        maxLength={MAX_SOUNDBOARD_CLIP_NAME_LEN}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitRename}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <button
        className="icon-btn icon-btn--sm"
        title={previewing ? 'Stop preview' : 'Preview'}
        aria-label={previewing ? `Stop preview of ${clip.name}` : `Preview ${clip.name}`}
        disabled={disabled && !previewing}
        onClick={() =>
          previewing ? stopClipPreview() : void playClip(clip.hash, 'custom', soundboardVolume, undefined, true)
        }
      >
        {previewing ? <Square size={14} /> : <Play size={14} />}
      </button>
      {/* The trigger key that used to sit here now lives in the hotkey-profile
          column, where the whole position -> clip mapping is readable at once.
          A blocked activation keeps its reason on the title, since the row has
          no space for an inline message and the cap is explained in the totals
          line above either way. */}
      <button
        className={`seg-btn soundboard-manager__state-btn ${clip.shared ? 'seg-btn--soundboard-active' : 'seg-btn--soundboard-inactive'}`}
        disabled={disabled || (!clip.shared && blockedReason !== null)}
        title={!clip.shared && blockedReason ? blockedReason : `${clip.shared ? 'Retract' : 'Share'} "${clip.name}"`}
        onClick={() => onSetShared(clip.hash, !clip.shared)}
      >
        <span>{clip.shared ? 'Active' : 'Inactive'}</span>
      </button>
      <button
        className="icon-btn icon-btn--sm soundboard-manager__remove-btn"
        disabled={disabled}
        title={`Remove "${clip.name}" from your library`}
        aria-label={`Remove ${clip.name}`}
        onClick={() => onRemoveClip(clip.hash)}
      >
        <X size={14} />
      </button>
    </div>
  );
}

