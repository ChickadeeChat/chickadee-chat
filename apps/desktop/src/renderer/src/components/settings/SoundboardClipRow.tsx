import { useSyncExternalStore } from 'react';
import { GripVertical, MoreHorizontal, Play, Scissors, Shapes, Square } from 'lucide-react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  clipTileColor,
  remainingActiveSlots,
} from '@chickadee/shared';
import { useDraft } from '../../hooks/useDraft';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { usePositionColors } from '../../hooks/useSoundboardTileSlots';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { renameClip, setClipShared } from '../../lib/soundboardLibrary';
import { playClip, previewingClipId, stopClipPreview, subscribeClipPreview } from '../../lib/soundboardPlayer';
import { contextMenuAnchor } from '../ContextMenu';
import { Toggle } from './Toggle';

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * Why a single clip can't be activated, or null. Library-wide — one more clip is
 * the same question on every inactive row — and the ONLY disabled-with-a-reason
 * state left: the GROUP button fills to the cap instead of refusing, so it is
 * never blocked and reports what didn't fit afterwards.
 */
function clipBlockedReason(clips: SoundboardLibraryClip[]): string | null {
  if (remainingActiveSlots(clips) > 0) return null;
  return `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active slots are in use. Deactivate another sound first.`;
}

interface ClipRowProps {
  clip: SoundboardLibraryClip;
  disabled: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
  onEditAppearance: (hash: string) => void;
  onEditTrim: (hash: string) => void;
  onMenu: (hash: string, x: number, y: number) => void;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
}

export function ClipRow({
  clip,
  disabled,
  isDragging,
  isDragOver,
  onGripPointerDown,
  onEditAppearance,
  onEditTrim,
  onMenu,
  renaming,
  onRenaming,
}: ClipRowProps): React.JSX.Element {
  const { clips, positions } = useSoundboardLibrary();
  const position = positions.get(clip.hash);
  const positionColors = usePositionColors();
  const blockedReason = clipBlockedReason(clips);
  const name = useDraft(clip.name, (next) => renameClip(clip.hash, next), { onSettle: () => onRenaming(false) });
  // Exact lookup, NOT resolveSoundboardIcon: here "no icon" must stay visually
  // distinct from "has an icon", so an unset clip gets the Shapes placeholder
  // rather than the panel's fallback glyph.
  const ClipIcon = clip.icon ? SOUNDBOARD_ICONS[clip.icon] : null;
  // A boolean snapshot, so a preview starting or ending re-renders only the rows it touches.
  const previewing = useSyncExternalStore(subscribeClipPreview, () => previewingClipId() === clip.hash);
  const tileColor = clipTileColor(clip, position, positionColors);

  return (
    <div
      className={`soundboard-manager__clip-row${clip.shared ? '' : ' soundboard-manager__clip-row--off'}${isDragging ? ' soundboard-manager__clip-row--dragging' : ''}${isDragOver ? ' soundboard-manager__clip-row--drop' : ''}`}
      data-soundboard-hash={clip.hash}
      onContextMenu={(e) => {
        if (disabled) return;
        e.preventDefault();
        const { x, y } = contextMenuAnchor(e);
        onMenu(clip.hash, x, y);
      }}
    >
      <span
        className={`soundboard-manager__grip soundboard-manager__clip-grip${disabled ? ' soundboard-manager__grip--disabled' : ''}`}
        title="Drag to reorder or move to another group"
        aria-label={`Drag ${clip.name}`}
        onPointerDown={(e) => onGripPointerDown(clip.hash, e)}
      >
        <GripVertical size={14} />
      </span>
      <button
        type="button"
        className={`soundboard-manager__tile${tileColor ? ' soundboard-manager__tile--colored' : ''}${clip.icon ? '' : ' soundboard-manager__tile--unset'}`}
        style={tileColor ? { background: tileColor } : undefined}
        title={position === undefined ? 'Icon and color' : `Position ${position + 1} · icon and color`}
        aria-label={`Change the appearance of ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditAppearance(clip.hash)}
      >
        {ClipIcon ? <ClipIcon size={14} /> : <Shapes size={14} />}
        {position !== undefined && (
          <span className="soundboard-manager__pos" aria-hidden>
            {position + 1}
          </span>
        )}
      </button>
      {renaming ? (
        <input
          className="input mod-row__select"
          {...name.inputProps}
          disabled={disabled}
          autoFocus
          maxLength={MAX_SOUNDBOARD_CLIP_NAME_LEN}
          onFocus={(e) => e.target.select()}
        />
      ) : (
        <span
          className="soundboard-manager__clip-name"
          title={clip.name}
          onDoubleClick={() => !disabled && onRenaming(true)}
        >
          {clip.name}
        </span>
      )}
      <span className="soundboard-manager__spacer" />
      <button
        type="button"
        className="soundboard-manager__duration"
        title={
          clip.trim
            ? `Trimmed to ${seconds(clip.durationMs)} of ${seconds(clip.trim.original.durationMs)} (click to change)`
            : `Trim (${seconds(clip.durationMs)})`
        }
        aria-label={`Trim ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditTrim(clip.hash)}
      >
        {clip.trim && <Scissors size={10} />}
        {seconds(clip.durationMs)}
      </button>
      <button
        className="icon-btn icon-btn--sm"
        title={previewing ? 'Stop preview' : 'Preview'}
        aria-label={previewing ? `Stop preview of ${clip.name}` : `Preview ${clip.name}`}
        disabled={disabled && !previewing}
        onClick={() =>
          previewing ? stopClipPreview() : void playClip(clip.hash, 'custom', true)
        }
      >
        {previewing ? <Square size={14} /> : <Play size={14} />}
      </button>
      {/* A blocked activation keeps its reason on the title: the row has no room
          for an inline message, and the header shows the active count either way. */}
      <span className="soundboard-manager__switch-slot">
        <Toggle
          on={clip.shared}
          disabled={disabled || (!clip.shared && blockedReason !== null)}
          label={`Share ${clip.name}`}
          title={!clip.shared && blockedReason ? blockedReason : `${clip.shared ? 'Retract' : 'Share'} "${clip.name}"`}
          onClick={() => setClipShared(clip.hash, !clip.shared)}
        />
      </span>
      <button
        type="button"
        className="icon-btn icon-btn--sm soundboard-manager__more"
        disabled={disabled}
        title="More"
        aria-label={`More actions for ${clip.name}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onMenu(clip.hash, r.left, r.bottom);
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}
