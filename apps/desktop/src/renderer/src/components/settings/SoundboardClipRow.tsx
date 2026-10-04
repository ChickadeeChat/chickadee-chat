import { useEffect, useState, useSyncExternalStore } from 'react';
import { GripVertical, MoreHorizontal, Play, Scissors, Shapes, Square } from 'lucide-react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import { MAX_SOUNDBOARD_CLIP_NAME_LEN } from '@chickadee/shared';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { renameClip, setClipShared } from '../../lib/soundboardLibrary';
import { playClip, previewingClipId, stopClipPreview, subscribeClipPreview } from '../../lib/soundboardPlayer';
import { contextMenuAnchor } from '../ContextMenu';
import { Toggle } from './Toggle';

/** The tile colour a clip shows: its own, or in per-position mode its position's. */
export function tileColorOf(
  clip: SoundboardLibraryClip,
  position: number | undefined,
  positionColors: string[] | null,
): string | null {
  if (!positionColors) return clip.color ?? null;
  return (position !== undefined && positionColors[position]) || null;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

interface ClipRowProps {
  clip: SoundboardLibraryClip;
  disabled: boolean;
  soundboardVolume: number;
  /** Why activating is currently blocked (the active-clip cap), or null. Never blocks DEactivating. */
  blockedReason: string | null;
  isDragging: boolean;
  isDragOver: boolean;
  onGripPointerDown: (hash: string, e: React.PointerEvent) => void;
  onEditAppearance: (hash: string) => void;
  onEditTrim: (hash: string) => void;
  onMenu: (hash: string, x: number, y: number) => void;
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
  /** 0-based trigger position, or undefined while the clip is inactive. */
  position: number | undefined;
  positionColors: string[] | null;
  /** The key bound to `position`, or ''. */
  hotkey: string;
  onShowPositions: () => void;
}

export function ClipRow({
  clip,
  disabled,
  soundboardVolume,
  blockedReason,
  isDragging,
  isDragOver,
  onGripPointerDown,
  onEditAppearance,
  onEditTrim,
  onMenu,
  renaming,
  onRenaming,
  position,
  positionColors,
  hotkey,
  onShowPositions,
}: ClipRowProps): React.JSX.Element {
  const [name, setName] = useState(clip.name);
  // Exact lookup, NOT resolveSoundboardIcon: here "no icon" must stay visually
  // distinct from "has an icon", so an unset clip gets the Shapes placeholder
  // rather than the panel's fallback glyph.
  const ClipIcon = clip.icon ? SOUNDBOARD_ICONS[clip.icon] : null;
  // A boolean snapshot, so a preview starting or ending re-renders only the rows it touches.
  const previewing = useSyncExternalStore(subscribeClipPreview, () => previewingClipId() === clip.hash);
  const tileColor = tileColorOf(clip, position, positionColors);

  useEffect(() => {
    setName(clip.name);
  }, [clip.name]);

  function commitRename(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== clip.name) renameClip(clip.hash, trimmed);
    else setName(clip.name);
    onRenaming(false);
  }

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
        title="Icon and color"
        aria-label={`Change the appearance of ${clip.name}`}
        disabled={disabled}
        onClick={() => onEditAppearance(clip.hash)}
      >
        {ClipIcon ? <ClipIcon size={14} /> : <Shapes size={14} />}
      </button>
      {renaming ? (
        <input
          className="input mod-row__select"
          value={name}
          disabled={disabled}
          autoFocus
          maxLength={MAX_SOUNDBOARD_CLIP_NAME_LEN}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            else if (e.key === 'Escape') {
              setName(clip.name);
              onRenaming(false);
            }
          }}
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
      <span className="soundboard-manager__spacer" />
      <span className="soundboard-manager__key-slot">
        {position !== undefined && (
          <button
            type="button"
            className="soundboard-manager__pos-btn"
            title={`Position ${position + 1} · ${hotkey || 'no key'} · edit in Positions`}
            aria-label={`Position ${position + 1} of ${clip.name}, ${hotkey || 'no key'}, edit in Positions`}
            onClick={onShowPositions}
          >
            <span className="soundboard-manager__pos">{position + 1}</span>
            {hotkey ? (
              <kbd className="soundboard-manager__kbd">{hotkey}</kbd>
            ) : (
              <span className="soundboard-manager__kbd soundboard-manager__kbd--unset">Set key</span>
            )}
          </button>
        )}
      </span>
      <button
        className="icon-btn icon-btn--sm"
        title={previewing ? 'Stop preview' : 'Preview'}
        aria-label={previewing ? `Stop preview of ${clip.name}` : `Preview ${clip.name}`}
        disabled={disabled && !previewing}
        onClick={() =>
          previewing ? stopClipPreview() : void playClip(clip.hash, 'custom', soundboardVolume, true)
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
        className="icon-btn icon-btn--sm"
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
