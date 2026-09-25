import { useMemo } from 'react';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibraryStatus } from '../../hooks/useSoundboardLibrary';
import { useSoundboardTileSlots } from '../../hooks/useSoundboardTileSlots';
import { normalizePositionColors } from '../../lib/soundboardPositions';
import { DEFAULTS } from '../../lib/settings';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SoundboardManager } from './SoundboardManager';
import { SoundboardStorageRow } from './SoundboardStorageRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { MidiLearnControl } from './MidiLearnControl';
import type { SettingsModalProps } from './types';
import { ROWS } from './settingsRows';

type SoundboardTabProps = Pick<
  SettingsModalProps,
  'midiAvailable' | 'selfColor' | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
>;

export function SoundboardTab({
  midiAvailable,
  selfColor,
  midiLearnTarget,
  onChangeMidiLearnTarget,
}: SoundboardTabProps): React.JSX.Element {
  const { addError } = useSoundboardLibraryStatus();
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

  const customDisabled = !soundboardEnabled || !soundboardCustomEnabled;
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();

  // The same lists Settings → Keybindings writes: one value, two entry points.
  const bindings = useSoundboardBindings();

  function setPositionKey(position: number, key: string): void {
    bindings.setHotkeys(bindings.hotkeys.map((k, i) => (i === position ? key : k)));
  }

  function setPositionMidiNote(position: number, note: number | null): void {
    bindings.setMidiNotes(bindings.midiNotes.map((n, i) => (i === position ? note : n)));
  }

  function setGroupKey(groupId: string, key: string): void {
    bindings.setGroupHotkeys({ ...bindings.groupHotkeys, [groupId]: key });
  }

  function setGroupMidiNote(groupId: string, note: number | null): void {
    bindings.setGroupMidiNotes({ ...bindings.groupMidiNotes, [groupId]: note });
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

  // A forced row is locked, and its hint has to say why: a dimmed row also loses
  // its tooltip to `pointer-events: none`.
  const tileSlots = useSoundboardTileSlots();

  return (
    <>
      <SettingsSection id="section-soundboard-general" />

      <ToggleRow
        row={ROWS.soundboardEnabled}
        value={soundboardEnabled}
        onChange={onChangeSoundboardEnabled}
      />

      <ToggleRow
        row={ROWS.soundboardButtonEnabled}
        value={soundboardButtonEnabled}
        onChange={onChangeSoundboardButtonEnabled}
        disabled={!soundboardEnabled}
      />

      <SliderRow
        row={ROWS.soundboardVolume}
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
        row={ROWS.soundboardPresetsEnabled}
        value={soundboardPresetsEnabled}
        onChange={onChangeSoundboardPresetsEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        row={ROWS.soundboardCustomEnabled}
        value={soundboardCustomEnabled}
        onChange={onChangeSoundboardCustomEnabled}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        row={ROWS.soundboardShowPeerSounds}
        value={soundboardShowPeerSounds}
        onChange={onChangeSoundboardShowPeerSounds}
        disabled={!soundboardEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-appearance" />

      <ToggleRow
        row={ROWS.soundboardIconsEnabled}
        hint={
          tileSlots.iconsForced
            ? 'Locked on while trigger keys replace icons. Set "Show trigger keys" to Off to change.'
            : undefined
        }
        value={tileSlots.icons}
        onChange={tileSlots.setIconsEnabled}
        disabled={!soundboardEnabled || tileSlots.iconsForced}
      />

      <ToggleRow
        row={ROWS.soundboardLabelsEnabled}
        hint={
          tileSlots.labelsForced
            ? 'Locked on while trigger keys replace labels. Set "Show trigger keys" to Off to change.'
            : undefined
        }
        value={tileSlots.labels}
        onChange={tileSlots.setLabelsEnabled}
        disabled={!soundboardEnabled || tileSlots.labelsForced}
      />

      <SegmentedRow
        row={ROWS.soundboardColorSource}
        value={soundboardColorSource}
        onChange={onChangeSoundboardColorSource}
        options={[
          { value: 'clip', label: 'Per clip' },
          { value: 'position', label: 'Per position' },
        ]}
        disabled={!soundboardEnabled}
      />

      <SegmentedRow
        row={ROWS.soundboardKeybindDisplay}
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
        row={ROWS.soundboardShowPeerIcons}
        value={soundboardShowPeerIcons}
        onChange={onChangeSoundboardShowPeerIcons}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        row={ROWS.soundboardShowPeerLabels}
        value={soundboardShowPeerLabels}
        onChange={onChangeSoundboardShowPeerLabels}
        disabled={!soundboardEnabled}
      />

      <ToggleRow
        row={ROWS.soundboardShowPeerColors}
        value={soundboardShowPeerColors}
        onChange={onChangeSoundboardShowPeerColors}
        disabled={!soundboardEnabled}
      />

      <hr className="settings-divider" />

      {addError && <p className="field-error">{addError}</p>}

      <SoundboardManager
        disabled={customDisabled}
        soundboardVolume={soundboardVolume}
        collapsedGroups={collapsedGroups}
        onToggleCollapseGroup={handleToggleCollapseGroup}
        hotkeys={bindings.hotkeys}
        onBindPositionKey={setPositionKey}
        midiNotes={bindings.midiNotes}
        onBindPositionMidiNote={setPositionMidiNote}
        learnTarget={midiLearnTarget}
        onChangeLearnTarget={onChangeMidiLearnTarget}
        selfColor={selfColor}
        positionColors={positionColors}
        onSetPositionColor={setPositionColor}
        groupHotkeys={bindings.groupHotkeys}
        onBindGroupKey={setGroupKey}
        groupMidiNotes={bindings.groupMidiNotes}
        onBindGroupMidiNote={setGroupMidiNote}
        midiAvailable={midiAvailable}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-storage" />

      <SoundboardStorageRow />

      <hr className="settings-divider" />
      <SettingsSection id="section-soundboard-keybindings" />

      <SettingsRow row={ROWS.soundboardPanelKey} disabled={!soundboardEnabled}>
        <div className="kb-position-row">
          <KeybindRow
            value={soundboardPanelKey}
            onChange={onChangeSoundboardPanelKey}
            clearLabel="Soundboard Panel keybind"
            disabled={!soundboardEnabled}
            conflict={conflictFor('soundboardPanelKey')}
          />
          <MidiLearnControl
            bindingId="soundboardPanelKey"
            label="the soundboard panel"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            disabled={!soundboardEnabled}
            conflict={midiConflictFor('soundboardPanelKey')}
          />
        </div>
      </SettingsRow>

      <SoundboardGlobalToggle disabled={customDisabled} />
    </>
  );
}
