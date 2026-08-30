import { useRef, useState } from 'react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import type { ClipPositionBinding } from '../../lib/soundboardPositions';
import { ClipRow } from './SoundboardClipRow';
import type { DragContext } from './SoundboardCategoryGroup';

/** OS drops carry File objects; the ingest path needs real filesystem paths. */
function resolveDroppedPaths(files: FileList): string[] {
  const paths: string[] = [];
  for (const file of Array.from(files)) {
    const path = window.chickadee?.getPathForFile(file);
    if (path) paths.push(path);
  }
  return paths;
}

interface ClipDropZoneProps extends DragContext {
  /** Identifies this zone — a category id — both for dragOverKey highlighting and as the data-soundboard-category hit-test attribute. */
  dropKey: string;
  clips: SoundboardLibraryClip[];
  disabled: boolean;
  soundboardVolume: number;
  onAddFilesFromPaths: (paths: string[], categoryId?: string) => void;
  onRemoveClip: (hash: string) => void;
  onRenameClip: (hash: string, name: string) => void;
  onEditIcon: (hash: string) => void;
  onEditColor: (hash: string) => void;
  onSetClipShared: (hash: string, shared: boolean) => void;
  /** Why activating anything here is blocked (the active-clip cap), or null. */
  blockedReason: string | null;
  positionBindings: Record<string, ClipPositionBinding>;
  onBindPositionKey: (position: number, key: string) => void;
}

/** One category's clip list — always rendered, even empty, so it's always a valid drop target (both for the internal pointer-based clip drag, and for OS files dragged in from Explorer). */
export function ClipDropZone({
  dropKey,
  clips,
  positionBindings,
  onBindPositionKey,
  disabled,
  soundboardVolume,
  onAddFilesFromPaths,
  onRemoveClip,
  onRenameClip,
  onEditIcon,
  onEditColor,
  onSetClipShared,
  blockedReason,
  draggingHash,
  dragOverKey,
  onGripPointerDown,
}: ClipDropZoneProps): React.JSX.Element {
  const [osDragOver, setOsDragOver] = useState(false);
  // dragenter/dragleave fire per child element; a depth counter turns them
  // into one enter/leave pair for the whole zone (mirrors FriendRow's file-drop handling).
  const osDragDepthRef = useRef(0);
  const hasFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files');

  return (
    <div
      className={`mod-banlist soundboard-manager__clips${dragOverKey === dropKey || osDragOver ? ' soundboard-manager__clips--drop' : ''}`}
      data-soundboard-category={dropKey}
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
              if (paths.length > 0) onAddFilesFromPaths(paths, dropKey);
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
            binding={positionBindings[clip.hash]}
            onBindPositionKey={onBindPositionKey}
            disabled={disabled}
            soundboardVolume={soundboardVolume}
            onRemoveClip={onRemoveClip}
            onRenameClip={onRenameClip}
            onEditIcon={onEditIcon}
            onEditColor={onEditColor}
            onSetShared={onSetClipShared}
            blockedReason={blockedReason}
            isDragging={draggingHash === clip.hash}
            isDragOver={dragOverKey === clip.hash}
            onGripPointerDown={onGripPointerDown}
          />
        ))
      )}
    </div>
  );
}

