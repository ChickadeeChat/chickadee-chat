import { useRef, useState } from 'react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import { addFilesFromPaths } from '../../lib/soundboardLibrary';
import { ClipRow } from './SoundboardClipRow';
import type { RowContext } from './SoundboardGroupRow';

/** OS drops carry File objects; the ingest path needs real filesystem paths. */
function resolveDroppedPaths(files: FileList): string[] {
  const paths: string[] = [];
  for (const file of Array.from(files)) {
    const path = window.chickadee?.getPathForFile(file);
    if (path) paths.push(path);
  }
  return paths;
}

interface ClipDropZoneProps extends RowContext {
  /** Identifies this zone — a group id — both for dragOverKey highlighting and as the data-soundboard-group hit-test attribute. */
  dropKey: string;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  /** Why activating anything here is blocked (the active-clip cap), or null. */
  blockedReason: string | null;
}

/** One group's clip list — always rendered, even empty, so it's always a valid drop target (both for the internal pointer-based clip drag, and for OS files dragged in from Explorer). */
export function ClipDropZone({
  dropKey,
  clips,
  disabled,
  soundboardVolume,
  blockedReason,
  draggingHash,
  dragOverKey,
  onGripPointerDown,
  onEditAppearance,
  onEditTrim,
  onClipMenu,
  renamingHash,
  onRenameClip,
  positionOf,
  positionColors,
  hotkeys,
  onShowPositions,
}: ClipDropZoneProps): React.JSX.Element {
  const [osDragOver, setOsDragOver] = useState(false);
  // dragenter/dragleave fire per child element; a depth counter turns them
  // into one enter/leave pair for the whole zone (mirrors FriendRow's file-drop handling).
  const osDragDepthRef = useRef(0);
  const hasFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');

  return (
    <div
      className={`soundboard-manager__clips${dragOverKey === dropKey || osDragOver ? ' soundboard-manager__clips--drop' : ''}`}
      data-soundboard-group={dropKey}
      onDragEnter={
        disabled
          ? undefined
          : (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              osDragDepthRef.current += 1;
              setOsDragOver(true);
            }
      }
      onDragOver={
        disabled
          ? undefined
          : (e) => {
              if (!hasFiles(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }
      }
      onDragLeave={
        disabled
          ? undefined
          : () => {
              osDragDepthRef.current = Math.max(0, osDragDepthRef.current - 1);
              if (osDragDepthRef.current === 0) setOsDragOver(false);
            }
      }
      onDrop={
        disabled
          ? undefined
          : (e) => {
              e.preventDefault();
              osDragDepthRef.current = 0;
              setOsDragOver(false);
              const paths = resolveDroppedPaths(e.dataTransfer.files);
              if (paths.length > 0) addFilesFromPaths(paths, dropKey);
            }
      }
    >
      {clips.length === 0 ? (
        <p className="soundboard-manager__empty-hint">Drag sounds here</p>
      ) : (
        clips.map((clip) => (
          <ClipRow
            key={clip.hash}
            clip={clip}
            disabled={disabled}
            soundboardVolume={soundboardVolume}
            blockedReason={blockedReason}
            isDragging={draggingHash === clip.hash}
            isDragOver={dragOverKey === clip.hash}
            onGripPointerDown={onGripPointerDown}
            onEditAppearance={onEditAppearance}
            onEditTrim={onEditTrim}
            onMenu={onClipMenu}
            renaming={renamingHash === clip.hash}
            onRenaming={(on) => onRenameClip(on ? clip.hash : null)}
            position={positionOf.get(clip.hash)}
            positionColors={positionColors}
            hotkey={hotkeys[positionOf.get(clip.hash) ?? -1] ?? ''}
            onShowPositions={onShowPositions}
          />
        ))
      )}
    </div>
  );
}

