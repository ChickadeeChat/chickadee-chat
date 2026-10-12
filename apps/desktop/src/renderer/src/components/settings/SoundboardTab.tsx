import { useMemo } from 'react';
import { useSetting } from '../../hooks/useSetting';
import { useSoundboardTileSlots } from '../../hooks/useSoundboardTileSlots';
import { normalizePositionColors } from '../../lib/soundboardPositions';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { Toggle } from './Toggle';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SoundboardManager } from './SoundboardManager';
import { SoundboardStorageRow } from './SoundboardStorageRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { MidiToggle } from './MidiToggle';
import { useSelfColor } from '../../hooks/useProfileSync';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';

export function SoundboardTab({ openSectionId }: { openSectionId?: string | null }): React.JSX.Element {
  const selfColor = useSelfColor();
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardColorSource] = useSetting('soundboardColorSource');
  const [rawSoundboardPositionColors, onChangeSoundboardPositionColors] = useSetting('soundboardPositionColors');
  const [soundboardVolume] = useSetting('soundboardVolume');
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

  // null when colouring by clip, which is what hides the manager's position swatches
  // and locks its per-clip ones — one value carrying the mode, as in App.
  const positionColors = soundboardColorSource === 'position' ? normalizePositionColors(rawSoundboardPositionColors) : null;

  // Normalized first, as the binding writers are: mapping over a short stored
  // list would drop a write past its end.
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
      <SettingsCard id="section-soundboard-general">
        <ToggleRow
          row={ROWS.soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardButtonEnabled}
          disabled={!soundboardEnabled}
        />

        <SliderRow
          row={ROWS.soundboardVolume}
          disabled={!soundboardEnabled}
          slider={{
            min: 0,
            max: 1,
            step: 0.05,
            markers: [0, 0.25, 0.5, 0.75, 1],
            labels: [
              { value: 0, text: '0%' },
              { value: 0.25, text: '25%' },
              { value: 0.5, text: '50%' },
              { value: 0.75, text: '75%' },
              { value: 1, text: '100%' },
            ],
          }}
        />

        <ToggleRow
          row={ROWS.soundboardPresetsEnabled}
          disabled={!soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardCustomEnabled}
          disabled={!soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardShowPeerSounds}
          disabled={!soundboardEnabled}
        />
      </SettingsCard>

      <SettingsCard id="section-soundboard-appearance">
        <SettingsRow
          row={ROWS.soundboardIconsEnabled}
          hint={
            tileSlots.iconsForced
              ? 'Locked on while trigger keys replace icons. Set "Show trigger keys" to Off to change.'
              : undefined
          }
          disabled={!soundboardEnabled || tileSlots.iconsForced}
        >
          <Toggle on={tileSlots.icons} onClick={() => tileSlots.setIconsEnabled(!tileSlots.icons)} />
        </SettingsRow>

        <SettingsRow
          row={ROWS.soundboardLabelsEnabled}
          hint={
            tileSlots.labelsForced
              ? 'Locked on while trigger keys replace labels. Set "Show trigger keys" to Off to change.'
              : undefined
          }
          disabled={!soundboardEnabled || tileSlots.labelsForced}
        >
          <Toggle on={tileSlots.labels} onClick={() => tileSlots.setLabelsEnabled(!tileSlots.labels)} />
        </SettingsRow>

        <SegmentedRow
          row={ROWS.soundboardColorSource}
          options={[
            { value: 'clip', label: 'Per clip' },
            { value: 'position', label: 'Per position' },
          ]}
          disabled={!soundboardEnabled}
        />

        <SegmentedRow
          row={ROWS.soundboardKeybindDisplay}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'icon', label: 'Icon' },
            { value: 'label', label: 'Label' },
          ]}
          disabled={!soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardShowPeerIcons}
          disabled={!soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardShowPeerLabels}
          disabled={!soundboardEnabled}
        />

        <ToggleRow
          row={ROWS.soundboardShowPeerColors}
          disabled={!soundboardEnabled}
        />
      </SettingsCard>

      <SettingsCard wide className="settings-card--tabs">
        <SoundboardManager
          disabled={customDisabled}
          soundboardVolume={soundboardVolume}
          collapsedGroups={collapsedGroups}
          onToggleCollapseGroup={handleToggleCollapseGroup}
          selfColor={selfColor}
          positionColors={positionColors}
          onSetPositionColor={setPositionColor}
          openSectionId={openSectionId}
        />
      </SettingsCard>

      <SettingsCard id="section-soundboard-storage">
        <SoundboardStorageRow />
      </SettingsCard>

      <SettingsCard id="section-soundboard-keybindings">
        <BindingRow row={ROWS.soundboardPanelKey} disabled={!soundboardEnabled} />

        <SoundboardGlobalToggle disabled={customDisabled} />

        <MidiToggle />
      </SettingsCard>
    </>
  );
}
