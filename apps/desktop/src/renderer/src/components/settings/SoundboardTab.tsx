import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useSetting } from '../../hooks/useSetting';
import { normalizeHotkeys } from '../../lib/soundboardPositions';
import { DEFAULTS } from '../../lib/settings';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SoundboardManager } from './SoundboardManager';
import { SoundboardStorageRow } from './SoundboardStorageRow';
import type { SettingsModalProps } from './types';

type SoundboardTabProps = Pick<
  SettingsModalProps,
  | 'soundboardIconsEnabled' | 'onChangeSoundboardIconsEnabled'
  | 'soundboardLabelsEnabled' | 'onChangeSoundboardLabelsEnabled'
  | 'selfColor'
  | 'onSetSoundboardClipIcon'
  | 'onSetSoundboardClipColor'
  | 'soundboardOwnClips' | 'soundboardCategories' | 'soundboardActiveClipCount'
  | 'onAddSoundboardFiles' | 'onAddSoundboardFilesFromPaths' | 'isAddingSoundboardFiles' | 'onRemoveSoundboardClip' | 'soundboardAddError'
  | 'onCreateSoundboardCategory' | 'onRenameSoundboardCategory' | 'onDeleteSoundboardCategory'
  | 'onSetSoundboardClipShared' | 'onSetSoundboardCategoryShared' | 'onMoveSoundboardClip' | 'onReorderSoundboardCategory' | 'soundboardHotkeys' | 'onChangeSoundboardHotkeys' | 'soundboardActiveOwnClips' | 'onRenameSoundboardClip' | 'soundboardActionError'
>;

export function SoundboardTab({
  soundboardIconsEnabled,
  onChangeSoundboardIconsEnabled,
  soundboardLabelsEnabled,
  onChangeSoundboardLabelsEnabled,
  selfColor,
  onSetSoundboardClipIcon,
  onSetSoundboardClipColor,
  soundboardOwnClips,
  soundboardCategories,
  soundboardActiveClipCount,
  onAddSoundboardFiles,
  onAddSoundboardFilesFromPaths,
  isAddingSoundboardFiles,
  onRemoveSoundboardClip,
  soundboardAddError,
  onCreateSoundboardCategory,
  onRenameSoundboardCategory,
  onDeleteSoundboardCategory,
  onSetSoundboardClipShared,
  onSetSoundboardCategoryShared,
  onMoveSoundboardClip,
  onReorderSoundboardCategory,
  soundboardHotkeys,
  onChangeSoundboardHotkeys,
  soundboardActiveOwnClips,
  onRenameSoundboardClip,
  soundboardActionError,
}: SoundboardTabProps): React.JSX.Element {
  const [soundboardButtonEnabled, onChangeSoundboardButtonEnabled] = useSetting('soundboardButtonEnabled');
  const [soundboardCustomEnabled, onChangeSoundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled, onChangeSoundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardKeybindDisplay, onChangeSoundboardKeybindDisplay] = useSetting('soundboardKeybindDisplay');
  const [soundboardPanelKey, onChangeSoundboardPanelKey] = useSetting('soundboardPanelKey');
  const [soundboardPresetsEnabled, onChangeSoundboardPresetsEnabled] = useSetting('soundboardPresetsEnabled');
  const [soundboardShowPeerSounds, onChangeSoundboardShowPeerSounds] = useSetting('soundboardShowPeerSounds');
  const [soundboardShowPeerColors, onChangeSoundboardShowPeerColors] = useSetting('soundboardShowPeerColors');
  const [soundboardShowPeerIcons, onChangeSoundboardShowPeerIcons] = useSetting('soundboardShowPeerIcons');
  const [soundboardShowPeerLabels, onChangeSoundboardShowPeerLabels] = useSetting('soundboardShowPeerLabels');
  const [soundboardVolume, onChangeSoundboardVolume] = useSetting('soundboardVolume');
  const customDisabled = !soundboardEnabled || !soundboardCustomEnabled;
  const conflictFor = useKeybindConflicts();

  // The same array Settings → Keybindings writes — one value, two entry points.
  // Normalized first because the persisted default is `[]`: mapping over a
  // short array would silently drop a write to any position past its end.
  function setPositionKey(position: number, key: string): void {
    onChangeSoundboardHotkeys(normalizeHotkeys(soundboardHotkeys).map((k, i) => (i === position ? key : k)));
  }

  // A trigger key is shown IN the icon's slot or the label's, so the chosen
  // slot is forced on and its row locked for as long as trigger keys use it.
  // App owns the forcing itself (the values arriving here are already the
  // effective ones); this is only the affordance, and the hint has to say why —
  // a dimmed row also loses its tooltip to `pointer-events: none`.
  const iconsForced = soundboardKeybindDisplay === 'icon';
  const labelsForced = soundboardKeybindDisplay === 'label';

  return (
    <>
      <SettingsSection id="section-soundboard-general" title="General" />

      <ToggleRow
        label="Enable Soundboard"
        hint="Hear soundboard clips others trigger, and enables playing your own. Turns on background sync."
        value={soundboardEnabled}
        onChange={onChangeSoundboardEnabled}
      />

      <ToggleRow
        label="Show Soundboard button"
        hint="Show the Soundboard button in the title bar to open the soundboard panel. Turn off if you only want to hear sounds others trigger."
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
          markers: [0, 0.25, 0.5, 0.75, 1],
          labels: [
            { value: 0, text: '0%' },
            { value: 0.25, text: '25%' },
            { value: 0.5, text: '50%' },
            { value: 0.75, text: '75%' },
            { value: 1, text: '100%' },
          ],
          defaultValue: DEFAULTS.soundboardVolume,
        }}
      />

      <ToggleRow
        label="Preset sounds"
        hint="Show the bundled preset clips."
        value={soundboardPresetsEnabled}
        onChange={onChangeSoundboardPresetsEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Custom sounds"
        hint="Play and share your own custom sound clips. Turn off to only use presets (your added clips stay saved but stop syncing to others)."
        value={soundboardCustomEnabled}
        onChange={onChangeSoundboardCustomEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' sounds"
        hint="Show sounds shared by other users in the soundboard panel. You will still hear sounds others play."
        value={soundboardShowPeerSounds}
        onChange={onChangeSoundboardShowPeerSounds}
        disabled={!soundboardEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-appearance" title="Tile Appearance" />

      <ToggleRow
        label="Tile icons"
        hint={
          iconsForced
            ? 'Kept on while trigger keys take the icon’s place. Set "Show trigger keys" to Off to change it.'
            : 'Show an icon on every soundboard tile.'
        }
        value={soundboardIconsEnabled}
        onChange={onChangeSoundboardIconsEnabled}
        disabled={!soundboardEnabled || iconsForced}
      />

      <ToggleRow
        label="Tile labels"
        hint={
          labelsForced
            ? 'Kept on while trigger keys take the name’s place. Set "Show trigger keys" to Off to change it.'
            : 'Show the sound name on every soundboard tile.'
        }
        value={soundboardLabelsEnabled}
        onChange={onChangeSoundboardLabelsEnabled}
        disabled={!soundboardEnabled || labelsForced}
      />

      <SegmentedRow
        label="Show trigger keys"
        hint="Show keybinds on tiles in place of the icon or name."
        value={soundboardKeybindDisplay}
        onChange={onChangeSoundboardKeybindDisplay}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'icon', label: 'Icon' },
          { value: 'label', label: 'Label' },
        ]}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' tile icons"
        hint="Show a glyph on other users' tiles. Off leaves them label-only; your own tiles are unaffected."
        value={soundboardShowPeerIcons}
        onChange={onChangeSoundboardShowPeerIcons}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' tile labels"
        hint="Show the sound name on other users' tiles. Off leaves them icon-only; your own tiles are unaffected."
        value={soundboardShowPeerLabels}
        onChange={onChangeSoundboardShowPeerLabels}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' tile colors"
        hint="Paint other users' tiles in the color they picked. Off leaves them the default; your own colors are unaffected."
        value={soundboardShowPeerColors}
        onChange={onChangeSoundboardShowPeerColors}
        disabled={!soundboardEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-catalog" title="Sound Catalog" />

      {soundboardAddError && <p className="field-error">{soundboardAddError}</p>}

      {/* Not a row of its own: an appearing/vanishing line above the manager
          pushed the whole clip list down and back. The manager renders it in
          its always-present totals line instead. */}
      <SoundboardManager
        clips={soundboardOwnClips}
        categories={soundboardCategories}
        activeClipCount={soundboardActiveClipCount}
        notice={soundboardActionError}
        disabled={customDisabled}
        soundboardVolume={soundboardVolume}
        onAddFiles={onAddSoundboardFiles}
        onAddFilesFromPaths={onAddSoundboardFilesFromPaths}
        isAddingFiles={isAddingSoundboardFiles}
        onRemoveClip={onRemoveSoundboardClip}
        onCreateCategory={onCreateSoundboardCategory}
        onRenameCategory={onRenameSoundboardCategory}
        onDeleteCategory={onDeleteSoundboardCategory}
        onSetClipShared={onSetSoundboardClipShared}
        onSetCategoryShared={onSetSoundboardCategoryShared}
        onMoveClip={onMoveSoundboardClip}
        onReorderCategory={onReorderSoundboardCategory}
        activeOwnClips={soundboardActiveOwnClips}
        hotkeys={soundboardHotkeys}
        onBindPositionKey={setPositionKey}
        onRenameClip={onRenameSoundboardClip}
        selfColor={selfColor}
        onSetClipIcon={onSetSoundboardClipIcon}
        onSetClipColor={onSetSoundboardClipColor}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-storage" title="Storage" />

      <SoundboardStorageRow clips={soundboardOwnClips} />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-keybindings" title="Keybindings" />

      <SettingsRow label="Soundboard Panel Key" hint="Toggle the soundboard panel visibility." disabled={!soundboardEnabled}>
        <KeybindRow
          value={soundboardPanelKey}
          onChange={onChangeSoundboardPanelKey}
          clearLabel="Soundboard Panel keybind"
          disabled={!soundboardEnabled}
          conflict={conflictFor('soundboardPanelKey')}
        />
      </SettingsRow>
    </>
  );
}
