import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SoundboardTriggerToggles } from './SoundboardTriggerToggles';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useSetting } from '../../hooks/useSetting';
import { groupId, positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardPositionsSectionProps {
  soundboardPanelKey: string;
  onChangeSoundboardPanelKey: (key: string) => void;
  panelMidiNote?: number | null;
  onChangePanelMidiNote?: (note: number | null) => void;
  learnPanel?: boolean;
  onChangeLearnPanel?: (learning: boolean) => void;
  soundboardEnabled: boolean;
  hotkeys: string[];
  onChangeHotkeys: (keys: string[]) => void;
  midiNotes: (number | null)[];
  onChangeMidiNotes: (notes: (number | null)[]) => void;
  midiAvailable: boolean;
  midiDeviceCount: number;
  /** Which position is currently capturing a pad press, or null. */
  learnPosition: number | null;
  onChangeLearnPosition: (position: number | null) => void;
  /** Active clips in display order — index N is what position N plays right now. */
  activeOwnClips: SoundboardLibraryClip[];
  groups?: SoundboardGroup[];
  groupHotkeys?: Record<string, string>;
  onChangeGroupHotkeys?: (keys: Record<string, string>) => void;
  groupMidiNotes?: Record<string, number | null>;
  onChangeGroupMidiNotes?: (notes: Record<string, number | null>) => void;
  learnGroup?: string | null;
  onChangeLearnGroup?: (groupId: string | null) => void;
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
  panelMidiNote,
  onChangePanelMidiNote,
  learnPanel,
  onChangeLearnPanel,
  soundboardEnabled,
  hotkeys,
  onChangeHotkeys,
  midiNotes,
  onChangeMidiNotes,
  midiAvailable,
  midiDeviceCount,
  learnPosition,
  onChangeLearnPosition,
  activeOwnClips,
  groups,
  groupHotkeys,
  onChangeGroupHotkeys,
  groupMidiNotes,
  onChangeGroupMidiNotes,
  learnGroup,
  onChangeLearnGroup,
  disabled,
}: SoundboardPositionsSectionProps): React.JSX.Element {
  function setKeyAt(position: number, key: string): void {
    onChangeHotkeys(hotkeys.map((k, i) => (i === position ? key : k)));
  }

  function setNoteAt(position: number, note: number | null): void {
    onChangeMidiNotes(midiNotes.map((n, i) => (i === position ? note : n)));
  }

  const conflictFor = useKeybindConflicts(groups);
  const [midiEnabled] = useSetting('soundboardMidiEnabled');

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
          {midiEnabled && (
            <button
              type="button"
              className={`seg-btn${learnPanel ? ' seg-btn--armed-danger' : ''}`}
              disabled={!soundboardEnabled || !midiAvailable}
              title={learnPanel ? 'Press a pad on your controller' : 'Assign a MIDI note to toggle the soundboard panel'}
              onClick={() => onChangeLearnPanel?.(!learnPanel)}
            >
              {learnPanel ? 'Press a pad…' : panelMidiNote !== null && panelMidiNote !== undefined ? `Note ${panelMidiNote}` : 'Learn'}
            </button>
          )}
          {midiEnabled && panelMidiNote !== null && panelMidiNote !== undefined && (
            <button
              type="button"
              className="seg-btn"
              disabled={!soundboardEnabled}
              title="Clear the MIDI note for the soundboard panel"
              onClick={() => onChangePanelMidiNote?.(null)}
            >
              Clear
            </button>
          )}
        </div>
      </SettingsRow>

      <SoundboardTriggerToggles midiAvailable={midiAvailable} midiDeviceCount={midiDeviceCount} disabled={disabled} />

      {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
        const clip = activeOwnClips[position];
        const learning = learnPosition === position;
        const note = midiNotes[position];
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
              {midiEnabled && (
                <button
                  type="button"
                  className={`seg-btn${learning ? ' seg-btn--armed-danger' : ''}`}
                  disabled={disabled || !midiAvailable}
                  title={learning ? 'Press a pad on your controller' : 'Assign a MIDI note to this position'}
                  onClick={() => onChangeLearnPosition(learning ? null : position)}
                >
                  {learning ? 'Press a pad…' : note !== null && note !== undefined ? `Note ${note}` : 'Learn'}
                </button>
              )}
              {midiEnabled && note !== null && note !== undefined && (
                <button
                  type="button"
                  className="seg-btn"
                  disabled={disabled}
                  title={`Clear the MIDI note for position ${position + 1}`}
                  onClick={() => setNoteAt(position, null)}
                >
                  Clear
                </button>
              )}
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
          const learning = learnGroup === group.id;
          const note = groupMidiNotes?.[group.id];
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
                {midiEnabled && (
                  <button
                    type="button"
                    className={`seg-btn${learning ? ' seg-btn--armed-danger' : ''}`}
                    disabled={disabled || !midiAvailable}
                    title={learning ? 'Press a pad on your controller' : 'Assign a MIDI note to this group'}
                    onClick={() => onChangeLearnGroup?.(learning ? null : group.id)}
                  >
                    {learning ? 'Press a pad…' : note !== null && note !== undefined ? `Note ${note}` : 'Learn'}
                  </button>
                )}
                {midiEnabled && note !== null && note !== undefined && (
                  <button
                    type="button"
                    className="seg-btn"
                    disabled={disabled}
                    title={`Clear the MIDI note for "${group.name}"`}
                    onClick={() => onChangeGroupMidiNotes?.({ ...(groupMidiNotes ?? {}), [group.id]: null })}
                  >
                    Clear
                  </button>
                )}
              </div>
            </SettingsRow>
          );
        })
      )}
    </>
  );
}
