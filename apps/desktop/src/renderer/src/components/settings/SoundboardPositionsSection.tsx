import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { MidiLearnControl } from './MidiLearnControl';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { groupId, positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardPositionsSectionProps {
  soundboardPanelKey: string;
  onChangeSoundboardPanelKey: (key: string) => void;
  soundboardEnabled: boolean;
  hotkeys: string[];
  onChangeHotkeys: (keys: string[]) => void;
  midiNotes: (number | null)[];
  onChangeMidiNotes: (notes: (number | null)[]) => void;
  midiAvailable: boolean;
  /** Which binding id is capturing the next pad press, or null. */
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  /** Active clips in display order — index N is what position N plays right now. */
  activeOwnClips: SoundboardLibraryClip[];
  groups?: SoundboardGroup[];
  groupHotkeys?: Record<string, string>;
  onChangeGroupHotkeys?: (keys: Record<string, string>) => void;
  groupMidiNotes?: Record<string, number | null>;
  onChangeGroupMidiNotes?: (notes: Record<string, number | null>) => void;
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
  hotkeys,
  onChangeHotkeys,
  midiNotes,
  onChangeMidiNotes,
  midiAvailable,
  learnTarget,
  onChangeLearnTarget,
  activeOwnClips,
  groups,
  groupHotkeys,
  onChangeGroupHotkeys,
  groupMidiNotes,
  onChangeGroupMidiNotes,
  disabled,
}: SoundboardPositionsSectionProps): React.JSX.Element {
  function setKeyAt(position: number, key: string): void {
    onChangeHotkeys(hotkeys.map((k, i) => (i === position ? key : k)));
  }

  function setNoteAt(position: number, note: number | null): void {
    onChangeMidiNotes(midiNotes.map((n, i) => (i === position ? note : n)));
  }

  const conflictFor = useKeybindConflicts(groups);
  const midiConflictFor = useMidiConflicts(groups);

  return (
    <>
      <SettingsSection id="section-kb-soundboard" title="Soundboard" />

      <SettingsRow label="Soundboard Panel Key" disabled={!soundboardEnabled}>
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
        const clip = activeOwnClips[position];
        return (
          <SettingsRow
            key={position}
            label={`Position ${position + 1}`}
            hint={clip ? clip.name : 'No active clip in this position'}
          >
            <div className="kb-position-row">
              <KeybindRow
                value={hotkeys[position] ?? ''}
                onChange={(key) => setKeyAt(position, key)}
                clearLabel={`Position ${position + 1} keybind`}
                conflict={conflictFor(positionId(position))}
              />
              <MidiLearnControl
                bindingId={positionId(position)}
                label={`position ${position + 1}`}
                note={midiNotes[position]}
                onChangeNote={(next) => setNoteAt(position, next)}
                learnTarget={learnTarget}
                onChangeLearnTarget={onChangeLearnTarget}
                available={midiAvailable}
                disabled={disabled}
                conflict={midiConflictFor(positionId(position))}
              />
            </div>
          </SettingsRow>
        );
      })}

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-soundboard-groups" title="Sound Groups" />

      {(!groups || groups.length === 0) ? (
        <SettingsRow label="Groups" hint="No groups yet. Add groups in Settings > Soundboard.">
          <span />
        </SettingsRow>
      ) : (
        groups.map((group) => {
          return (
            <SettingsRow key={group.id} label={group.name} hint="Activate or deactivate this group">
              <div className="kb-position-row">
                <KeybindRow
                  value={groupHotkeys?.[group.id] ?? ''}
                  onChange={(key) => onChangeGroupHotkeys?.({ ...(groupHotkeys ?? {}), [group.id]: key })}
                  clearLabel={`${group.name} keybind`}
                  disabled={disabled}
                  conflict={conflictFor(groupId(group.id))}
                />
                <MidiLearnControl
                  bindingId={groupId(group.id)}
                  label={`"${group.name}"`}
                  note={groupMidiNotes?.[group.id]}
                  onChangeNote={(next) => onChangeGroupMidiNotes?.({ ...(groupMidiNotes ?? {}), [group.id]: next })}
                  learnTarget={learnTarget}
                  onChangeLearnTarget={onChangeLearnTarget}
                  available={midiAvailable}
                  disabled={disabled}
                  conflict={midiConflictFor(groupId(group.id))}
                />
              </div>
            </SettingsRow>
          );
        })
      )}
    </>
  );
}
