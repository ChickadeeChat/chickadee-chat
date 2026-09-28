import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { MidiLearnControl } from './MidiLearnControl';
import { TriggerBinding } from './TriggerBinding';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';
import { ROWS } from './settingsRows';

interface SoundboardPositionsSectionProps {
  soundboardPanelKey: string;
  onChangeSoundboardPanelKey: (key: string) => void;
  soundboardEnabled: boolean;
  midiAvailable: boolean;
  /** Which binding id is capturing the next pad press, or null. */
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  disabled: boolean;
}

/**
 * Positional soundboard triggers: SOUNDBOARD_POSITION_COUNT slots that fire the
 * Nth active clip in the order the sounds manager shows. Nothing here
 * references a specific clip, so activating or deactivating clips re-points
 * every binding at once.
 *
 * The live "currently plays" name on each row is what makes a long column of
 * otherwise identical slots comprehensible — treat it as required, not decoration.
 */
export function SoundboardPositionsSection({
  soundboardPanelKey,
  onChangeSoundboardPanelKey,
  soundboardEnabled,
  midiAvailable,
  learnTarget,
  onChangeLearnTarget,
  disabled,
}: SoundboardPositionsSectionProps): React.JSX.Element {
  // Index N of `active` is what position N plays right now.
  const { active, groups } = useSoundboardLibrary();
  const bindings = useSoundboardBindings();
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
  const trigger = { bindings, conflictFor, midiConflictFor, learnTarget, onChangeLearnTarget, midiAvailable, disabled };

  return (
    <>
      <SettingsSection id="section-kb-soundboard" />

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
            learnTarget={learnTarget}
            onChangeLearnTarget={onChangeLearnTarget}
            available={midiAvailable}
            disabled={!soundboardEnabled}
            conflict={midiConflictFor('soundboardPanelKey')}
          />
        </div>
      </SettingsRow>

      <SoundboardGlobalToggle disabled={disabled} />

      {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
        const clip = active[position];
        return (
          <SettingsRow
            key={position}
            label={`Position ${position + 1}`}
            hint={clip ? clip.name : 'No active clip in this position'}
          >
            <div className="kb-position-row">
              <TriggerBinding target={{ position }} {...trigger} />
            </div>
          </SettingsRow>
        );
      })}

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-soundboard-groups" />

      {groups.length === 0 ? (
        <SettingsRow label="Groups" hint="No groups yet. Add groups in Settings > Soundboard.">
          <span />
        </SettingsRow>
      ) : (
        groups.map((group) => (
          <SettingsRow key={group.id} label={group.name} hint="Activate or deactivate this group">
            <div className="kb-position-row">
              <TriggerBinding target={{ group }} {...trigger} />
            </div>
          </SettingsRow>
        ))
      )}
    </>
  );
}
