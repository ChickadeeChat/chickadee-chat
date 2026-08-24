import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SoundboardManager } from './SoundboardManager';
import { SoundboardStorageRow } from './SoundboardStorageRow';
import type { SettingsModalProps } from './types';

type SoundboardTabProps = Pick<
  SettingsModalProps,
  | 'soundboardEnabled' | 'onChangeSoundboardEnabled'
  | 'soundboardButtonEnabled' | 'onChangeSoundboardButtonEnabled'
  | 'soundboardVolume' | 'onChangeSoundboardVolume'
  | 'soundboardPresetsEnabled' | 'onChangeSoundboardPresetsEnabled'
  | 'soundboardCustomEnabled' | 'onChangeSoundboardCustomEnabled'
  | 'soundboardIconsEnabled' | 'onChangeSoundboardIconsEnabled'
  | 'onSetSoundboardClipIcon'
  | 'soundboardOwnClips' | 'soundboardCategories' | 'soundboardStats'
  | 'onAddSoundboardFiles' | 'onAddSoundboardFilesFromPaths' | 'isAddingSoundboardFiles' | 'onRemoveSoundboardClip' | 'soundboardAddError'
  | 'onCreateSoundboardCategory' | 'onRenameSoundboardCategory' | 'onDeleteSoundboardCategory'
  | 'onSetSoundboardCategoryShared' | 'onMoveSoundboardClip' | 'onReorderSoundboardCategory' | 'soundboardHotkeys' | 'soundboardActiveOwnClips' | 'onRenameSoundboardClip' | 'soundboardActionError'
>;

export function SoundboardTab({
  soundboardEnabled,
  onChangeSoundboardEnabled,
  soundboardButtonEnabled,
  onChangeSoundboardButtonEnabled,
  soundboardVolume,
  onChangeSoundboardVolume,
  soundboardPresetsEnabled,
  onChangeSoundboardPresetsEnabled,
  soundboardCustomEnabled,
  onChangeSoundboardCustomEnabled,
  soundboardIconsEnabled,
  onChangeSoundboardIconsEnabled,
  onSetSoundboardClipIcon,
  soundboardOwnClips,
  soundboardCategories,
  soundboardStats,
  onAddSoundboardFiles,
  onAddSoundboardFilesFromPaths,
  isAddingSoundboardFiles,
  onRemoveSoundboardClip,
  soundboardAddError,
  onCreateSoundboardCategory,
  onRenameSoundboardCategory,
  onDeleteSoundboardCategory,
  onSetSoundboardCategoryShared,
  onMoveSoundboardClip,
  onReorderSoundboardCategory,
  soundboardHotkeys,
  soundboardActiveOwnClips,
  onRenameSoundboardClip,
  soundboardActionError,
}: SoundboardTabProps): React.JSX.Element {
  const customDisabled = !soundboardEnabled || !soundboardCustomEnabled;
  // Position N is the Nth ACTIVE clip, so the badge follows reordering for
  // free — that visible link is the point of showing it here at all.
  const positionKeys = Object.fromEntries(
    soundboardActiveOwnClips.flatMap((clip, i) => (soundboardHotkeys[i] ? [[clip.hash, soundboardHotkeys[i]]] : [])),
  );

  return (
    <>
      <ToggleRow
        label="Enable Soundboard"
        hint="Hear soundboard clips others trigger, and enables playing your own. Turns on background sync."
        value={soundboardEnabled}
        onChange={onChangeSoundboardEnabled}
      />

      <ToggleRow
        label="Show Soundboard button"
        hint="Show the Sounds button in the control bar. Turn off if you'd rather not trigger sounds yourself but still want to hear others'."
        value={soundboardButtonEnabled}
        onChange={onChangeSoundboardButtonEnabled}
        disabled={!soundboardEnabled}
      />

      <SliderRow
        label="Soundboard volume"
        hint="Playback volume for triggered clips."
        disabled={!soundboardEnabled}
        slider={{
          min: 0,
          max: 1,
          step: 0.05,
          value: soundboardVolume,
          onChange: onChangeSoundboardVolume,
          markers: [0, 0.5, 1.0],
          labels: [
            { value: 0, text: '0%' },
            { value: 0.5, text: '50%' },
            { value: 1.0, text: '100%' },
          ],
        }}
      />

      <ToggleRow
        label="Preset sounds"
        hint="Show the bundled preset clips. Turn off to only use your own custom sounds."
        value={soundboardPresetsEnabled}
        onChange={onChangeSoundboardPresetsEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Enable custom sounds"
        hint="Play and share your own custom sound clips. Turn off to only use presets — your added clips stay saved but stop syncing to others."
        value={soundboardCustomEnabled}
        onChange={onChangeSoundboardCustomEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Sound icons"
        hint="Show an icon on every soundboard tile. Off centres the sound's name instead."
        value={soundboardIconsEnabled}
        onChange={onChangeSoundboardIconsEnabled}
        disabled={!soundboardEnabled}
      />

      <hr className="settings-divider" />

      {soundboardAddError && <p className="field-error">{soundboardAddError}</p>}

      {soundboardActionError && <p className="field-error">{soundboardActionError}</p>}

      <SoundboardManager
        clips={soundboardOwnClips}
        categories={soundboardCategories}
        stats={soundboardStats}
        disabled={customDisabled}
        soundboardVolume={soundboardVolume}
        onAddFiles={onAddSoundboardFiles}
        onAddFilesFromPaths={onAddSoundboardFilesFromPaths}
        isAddingFiles={isAddingSoundboardFiles}
        onRemoveClip={onRemoveSoundboardClip}
        onCreateCategory={onCreateSoundboardCategory}
        onRenameCategory={onRenameSoundboardCategory}
        onDeleteCategory={onDeleteSoundboardCategory}
        onSetCategoryShared={onSetSoundboardCategoryShared}
        onMoveClip={onMoveSoundboardClip}
        onReorderCategory={onReorderSoundboardCategory}
        positionKeys={positionKeys}
        onRenameClip={onRenameSoundboardClip}
        onSetClipIcon={onSetSoundboardClipIcon}
      />

      <hr className="settings-divider" />

      <SoundboardStorageRow clips={soundboardOwnClips} />
    </>
  );
}
