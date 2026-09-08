import { useMemo } from 'react';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useSetting } from '../../hooks/useSetting';
import { normalizeHotkeys, normalizeMidiNotes, normalizePositionColors } from '../../lib/soundboardPositions';
import { DEFAULTS } from '../../lib/settings';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SoundboardManager } from './SoundboardManager';
import { SoundboardStorageRow } from './SoundboardStorageRow';
import { SoundboardTriggerToggles } from './SoundboardTriggerToggles';
import type { SettingsModalProps } from './types';

type SoundboardTabProps = Pick<
  SettingsModalProps,
  | 'midiAvailable' | 'midiDeviceCount'
  | 'soundboardIconsEnabled' | 'onChangeSoundboardIconsEnabled'
  | 'soundboardLabelsEnabled' | 'onChangeSoundboardLabelsEnabled'
  | 'selfColor'
  | 'onSetSoundboardClipIcon'
  | 'onSetSoundboardClipColor'
  | 'soundboardOwnClips' | 'soundboardGroups' | 'soundboardActiveClipCount'
  | 'onAddSoundboardFiles' | 'onAddSoundboardFilesFromPaths' | 'isAddingSoundboardFiles' | 'onRemoveSoundboardClip' | 'soundboardAddError'
  | 'onCreateSoundboardGroup' | 'onRenameSoundboardGroup' | 'onDeleteSoundboardGroup'
  | 'onSetSoundboardClipShared' | 'onSetSoundboardGroupShared' | 'onMoveSoundboardClip' | 'onReorderSoundboardGroup' | 'soundboardHotkeys' | 'onChangeSoundboardHotkeys' | 'soundboardActiveOwnClips' | 'onRenameSoundboardClip' | 'soundboardActionError'
  | 'soundboardMidiNotes' | 'onChangeSoundboardMidiNotes' | 'midiLearnPosition' | 'onChangeMidiLearnPosition'
  | 'soundboardGroupHotkeys' | 'onChangeSoundboardGroupHotkeys' | 'soundboardGroupMidiNotes' | 'onChangeSoundboardGroupMidiNotes' | 'midiLearnGroup' | 'onChangeMidiLearnGroup'
  | 'soundboardPanelMidiNote' | 'onChangeSoundboardPanelMidiNote' | 'midiLearnPanel' | 'onChangeMidiLearnPanel'
>;

export function SoundboardTab({
  midiAvailable,
  midiDeviceCount,
  soundboardIconsEnabled,
  onChangeSoundboardIconsEnabled,
  soundboardLabelsEnabled,
  onChangeSoundboardLabelsEnabled,
  selfColor,
  onSetSoundboardClipIcon,
  onSetSoundboardClipColor,
  soundboardOwnClips,
  soundboardGroups,
  soundboardActiveClipCount,
  onAddSoundboardFiles,
  onAddSoundboardFilesFromPaths,
  isAddingSoundboardFiles,
  onRemoveSoundboardClip,
  soundboardAddError,
  onCreateSoundboardGroup,
  onRenameSoundboardGroup,
  onDeleteSoundboardGroup,
  onSetSoundboardClipShared,
  onSetSoundboardGroupShared,
  onMoveSoundboardClip,
  onReorderSoundboardGroup,
  soundboardHotkeys,
  onChangeSoundboardHotkeys,
  soundboardMidiNotes,
  onChangeSoundboardMidiNotes,
  midiLearnPosition,
  onChangeMidiLearnPosition,
  soundboardGroupHotkeys,
  onChangeSoundboardGroupHotkeys,
  soundboardGroupMidiNotes,
  onChangeSoundboardGroupMidiNotes,
  midiLearnGroup,
  onChangeMidiLearnGroup,
  soundboardPanelMidiNote,
  onChangeSoundboardPanelMidiNote,
  midiLearnPanel,
  onChangeMidiLearnPanel,
  soundboardActiveOwnClips,
  onRenameSoundboardClip,
  soundboardActionError,
}: SoundboardTabProps): React.JSX.Element {
  const [soundboardButtonEnabled, onChangeSoundboardButtonEnabled] = useSetting('soundboardButtonEnabled');
  const [soundboardCustomEnabled, onChangeSoundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled, onChangeSoundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardKeybindDisplay, onChangeSoundboardKeybindDisplay] = useSetting('soundboardKeybindDisplay');
  const [soundboardColorSource, onChangeSoundboardColorSource] = useSetting('soundboardColorSource');
  const [rawSoundboardPositionColors, onChangeSoundboardPositionColors] = useSetting('soundboardPositionColors');
  const [soundboardPanelKey, onChangeSoundboardPanelKey] = useSetting('soundboardPanelKey');
  const [soundboardPresetsEnabled, onChangeSoundboardPresetsEnabled] = useSetting('soundboardPresetsEnabled');
  const [soundboardShowPeerSounds, onChangeSoundboardShowPeerSounds] = useSetting('soundboardShowPeerSounds');
  const [soundboardShowPeerColors, onChangeSoundboardShowPeerColors] = useSetting('soundboardShowPeerColors');
  const [soundboardShowPeerIcons, onChangeSoundboardShowPeerIcons] = useSetting('soundboardShowPeerIcons');
  const [soundboardShowPeerLabels, onChangeSoundboardShowPeerLabels] = useSetting('soundboardShowPeerLabels');
  const [soundboardVolume, onChangeSoundboardVolume] = useSetting('soundboardVolume');
  const [soundboardMidiEnabled] = useSetting('soundboardMidiEnabled');
  const [rawCollapsedGroups, onChangeCollapsedGroups] = useSetting('soundboardCollapsedGroups');
  const collapsedGroups = useMemo(
    () => new Set(Array.isArray(rawCollapsedGroups) ? rawCollapsedGroups : []),
    [rawCollapsedGroups],
  );

  function handleToggleCollapseGroup(groupId: string, collapsed?: boolean): void {
    const next = new Set(collapsedGroups);
    const shouldCollapse = collapsed !== undefined ? collapsed : !next.has(groupId);
    if (shouldCollapse) next.add(groupId);
    else next.delete(groupId);
    onChangeCollapsedGroups([...next]);
  }

  function handleDeleteGroup(id: string): void {
    if (collapsedGroups.has(id)) {
      const next = new Set(collapsedGroups);
      next.delete(id);
      onChangeCollapsedGroups([...next]);
    }
    onDeleteSoundboardGroup(id);
  }

  const customDisabled = !soundboardEnabled || !soundboardCustomEnabled;
  const conflictFor = useKeybindConflicts(soundboardGroups);

  // The same array Settings → Keybindings writes — one value, two entry points.
  // Normalized first because the persisted default is `[]`: mapping over a
  // short array would silently drop a write to any position past its end.
  function setPositionKey(position: number, key: string): void {
    onChangeSoundboardHotkeys(normalizeHotkeys(soundboardHotkeys).map((k, i) => (i === position ? key : k)));
  }

  function setPositionMidiNote(position: number, note: number | null): void {
    onChangeSoundboardMidiNotes(normalizeMidiNotes(soundboardMidiNotes).map((n, i) => (i === position ? note : n)));
  }

  function setGroupKey(groupId: string, key: string): void {
    onChangeSoundboardGroupHotkeys({ ...soundboardGroupHotkeys, [groupId]: key });
  }

  function setGroupMidiNote(groupId: string, note: number | null): void {
    onChangeSoundboardGroupMidiNotes({ ...soundboardGroupMidiNotes, [groupId]: note });
  }

  // null when colouring by clip, which is what hides the manager's position swatches
  // and locks its per-clip ones — one value carrying the mode, as in App.
  const positionColors = soundboardColorSource === 'position' ? normalizePositionColors(rawSoundboardPositionColors) : null;

  // setPositionKey's twin, normalized first for the same reason.
  function setPositionColor(position: number, color: string | null): void {
    onChangeSoundboardPositionColors(
      normalizePositionColors(rawSoundboardPositionColors).map((c, i) => (i === position ? (color ?? '') : c)),
    );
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
        hint="Hear and play soundboard clips, and enable background sync."
        value={soundboardEnabled}
        onChange={onChangeSoundboardEnabled}
      />

      <ToggleRow
        label="Show Soundboard button"
        hint="Show the Soundboard button in the title bar."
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
        hint="Play and share custom sound clips. Turning off restricts playback to presets."
        value={soundboardCustomEnabled}
        onChange={onChangeSoundboardCustomEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' sounds"
        hint="Show clips shared by other users in the panel. Sounds remain audible."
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
            ? 'Locked on while trigger keys replace icons. Set "Show trigger keys" to Off to change.'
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
            ? 'Locked on while trigger keys replace labels. Set "Show trigger keys" to Off to change.'
            : 'Show the sound name on every soundboard tile.'
        }
        value={soundboardLabelsEnabled}
        onChange={onChangeSoundboardLabelsEnabled}
        disabled={!soundboardEnabled || labelsForced}
      />

      <SegmentedRow
        label="Tile colors"
        hint="Set tile color per clip, or per position."
        value={soundboardColorSource}
        onChange={onChangeSoundboardColorSource}
        options={[
          { value: 'clip', label: 'Per clip' },
          { value: 'position', label: 'Per position' },
        ]}
        disabled={!soundboardEnabled}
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
        hint="Show icons on clips shared by other users."
        value={soundboardShowPeerIcons}
        onChange={onChangeSoundboardShowPeerIcons}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' tile labels"
        hint="Show sound names on clips shared by other users."
        value={soundboardShowPeerLabels}
        onChange={onChangeSoundboardShowPeerLabels}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        label="Other users' tile colors"
        hint="Show colors chosen by other users on their clips."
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
        groups={soundboardGroups}
        activeClipCount={soundboardActiveClipCount}
        notice={soundboardActionError}
        disabled={customDisabled}
        soundboardVolume={soundboardVolume}
        onAddFiles={onAddSoundboardFiles}
        onAddFilesFromPaths={onAddSoundboardFilesFromPaths}
        isAddingFiles={isAddingSoundboardFiles}
        onRemoveClip={onRemoveSoundboardClip}
        onCreateGroup={onCreateSoundboardGroup}
        onRenameGroup={onRenameSoundboardGroup}
        onDeleteGroup={handleDeleteGroup}
        collapsedGroups={collapsedGroups}
        onToggleCollapseGroup={handleToggleCollapseGroup}
        onSetClipShared={onSetSoundboardClipShared}
        onSetGroupShared={onSetSoundboardGroupShared}
        onMoveClip={onMoveSoundboardClip}
        onReorderGroup={onReorderSoundboardGroup}
        activeOwnClips={soundboardActiveOwnClips}
        hotkeys={soundboardHotkeys}
        onBindPositionKey={setPositionKey}
        midiNotes={soundboardMidiNotes}
        onBindPositionMidiNote={setPositionMidiNote}
        learnPosition={midiLearnPosition}
        onLearnPosition={onChangeMidiLearnPosition}
        onRenameClip={onRenameSoundboardClip}
        selfColor={selfColor}
        onSetClipIcon={onSetSoundboardClipIcon}
        onSetClipColor={onSetSoundboardClipColor}
        positionColors={positionColors}
        onSetPositionColor={setPositionColor}
        groupHotkeys={soundboardGroupHotkeys}
        onBindGroupKey={setGroupKey}
        groupMidiNotes={soundboardGroupMidiNotes}
        onBindGroupMidiNote={setGroupMidiNote}
        midiEnabled={soundboardMidiEnabled}
        midiAvailable={midiAvailable}
        learnGroup={midiLearnGroup}
        onLearnGroup={onChangeMidiLearnGroup}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-storage" title="Storage" />

      <SoundboardStorageRow clips={soundboardOwnClips} />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-keybindings" title="Keybindings" />

      <SettingsRow label="Soundboard Panel Key" hint="Toggle the soundboard panel visibility." disabled={!soundboardEnabled}>
        <div className="kb-position-row">
          <KeybindRow
            value={soundboardPanelKey}
            onChange={onChangeSoundboardPanelKey}
            clearLabel="Soundboard Panel keybind"
            disabled={!soundboardEnabled}
            conflict={conflictFor('soundboardPanelKey')}
          />
          {soundboardMidiEnabled && (
            <button
              type="button"
              className={`seg-btn${midiLearnPanel ? ' seg-btn--armed-danger' : ''}`}
              disabled={!soundboardEnabled || !midiAvailable}
              title={midiLearnPanel ? 'Press a pad on your controller' : 'Assign a MIDI note to toggle the soundboard panel'}
              onClick={() => onChangeMidiLearnPanel(!midiLearnPanel)}
            >
              {midiLearnPanel ? 'Press a pad…' : soundboardPanelMidiNote !== null && soundboardPanelMidiNote !== undefined ? `Note ${soundboardPanelMidiNote}` : 'Learn'}
            </button>
          )}
          {soundboardMidiEnabled && soundboardPanelMidiNote !== null && soundboardPanelMidiNote !== undefined && (
            <button
              type="button"
              className="seg-btn"
              disabled={!soundboardEnabled}
              title="Clear the MIDI note for the soundboard panel"
              onClick={() => onChangeSoundboardPanelMidiNote(null)}
            >
              Clear
            </button>
          )}
        </div>
      </SettingsRow>

      <SoundboardTriggerToggles midiAvailable={midiAvailable} midiDeviceCount={midiDeviceCount} disabled={customDisabled} />
    </>
  );
}
