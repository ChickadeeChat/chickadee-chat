import type { SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardPositionsSectionProps {
  soundboardPanelKey: string;
  onChangeSoundboardPanelKey: (key: string) => void;
  soundboardEnabled: boolean;
  hotkeys: string[];
  onChangeHotkeys: (keys: string[]) => void;
  midiNotes: (number | null)[];
  onChangeMidiNotes: (notes: (number | null)[]) => void;
  global: boolean;
  onChangeGlobal: (on: boolean) => void;
  midiEnabled: boolean;
  onChangeMidiEnabled: (on: boolean) => void;
  midiAvailable: boolean;
  midiDeviceCount: number;
  /** Which position is currently capturing a pad press, or null. */
  learnPosition: number | null;
  onChangeLearnPosition: (position: number | null) => void;
  /** Active clips in display order — index N is what position N plays right now. */
  activeOwnClips: SoundboardLibraryClip[];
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
  global,
  onChangeGlobal,
  midiEnabled,
  onChangeMidiEnabled,
  midiAvailable,
  midiDeviceCount,
  learnPosition,
  onChangeLearnPosition,
  activeOwnClips,
  disabled,
}: SoundboardPositionsSectionProps): React.JSX.Element {
  function setKeyAt(position: number, key: string): void {
    onChangeHotkeys(hotkeys.map((k, i) => (i === position ? key : k)));
  }

  function setNoteAt(position: number, note: number | null): void {
    onChangeMidiNotes(midiNotes.map((n, i) => (i === position ? note : n)));
  }

  const conflictFor = useKeybindConflicts();

  const midiHint = !midiEnabled
    ? 'Trigger sounds from a MIDI controller such as a launchpad. Works while other apps are focused, with no key conflicts.'
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected.`
      : 'MIDI is unavailable in this environment.';

  return (
    <>
      <SettingsSection id="section-kb-soundboard" title="Soundboard" />

      <SettingsRow label="Soundboard Panel Key" disabled={!soundboardEnabled}>
        <KeybindRow
          value={soundboardPanelKey}
          onChange={onChangeSoundboardPanelKey}
          clearLabel="Soundboard Panel keybind"
          disabled={!soundboardEnabled}
          conflict={conflictFor('soundboardPanelKey')}
        />
      </SettingsRow>

      <ToggleRow
        label="Trigger while other apps are focused"
        hint="Trigger soundboard hotkeys globally while in other apps."
        value={global}
        onChange={onChangeGlobal}
        disabled={disabled}
      />

      <ToggleRow label="MIDI input" hint={midiHint} value={midiEnabled} onChange={onChangeMidiEnabled} disabled={disabled} />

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
    </>
  );
}
