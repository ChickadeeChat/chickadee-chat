import type { SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { ToggleRow } from './ToggleRow';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardPositionsSectionProps {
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

/** F1..F12 — the safest default set, since letters fire while typing in other apps. */
function fKeys(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `F${i + 1}`);
}

/**
 * Positional soundboard triggers: 12 slots that fire the Nth active clip in the
 * order the sounds manager shows. Nothing here references a specific clip, so
 * swapping which categories are Active re-points every binding at once.
 *
 * The live "currently plays" name on each row is what makes 12 otherwise
 * identical slots comprehensible — treat it as required, not decoration.
 */
export function SoundboardPositionsSection({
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

  const midiHint = !midiEnabled
    ? 'Trigger sounds from a MIDI controller such as a launchpad. Works while other apps are focused, with no key conflicts.'
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected.`
      : 'MIDI is unavailable in this environment.';

  return (
    <>
      <SettingsSection id="section-kb-soundboard" title="Soundboard" />

      <ToggleRow
        label="Trigger while other apps are focused"
        hint="Lets sounds fire while you're in a game. Note these keys aren't consumed — a bound F5 still refreshes whatever app you're in, and a bound letter fires while you type. Function keys are safest."
        value={global}
        onChange={onChangeGlobal}
        disabled={disabled}
      />

      <ToggleRow label="MIDI input" hint={midiHint} value={midiEnabled} onChange={onChangeMidiEnabled} disabled={disabled} />

      <SettingsRow
        label="Quick fill"
        hint="Positions play your active clips in the order the sounds manager lists them, so re-ordering categories re-points every binding at once."
      >
        <button className="seg-btn" disabled={disabled} onClick={() => onChangeHotkeys(fKeys(SOUNDBOARD_POSITION_COUNT))}>
          Use F1-F12
        </button>
      </SettingsRow>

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
