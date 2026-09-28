import type { SoundboardGroup } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { groupId, positionId } from '../../lib/keybindConflicts';
import type { SoundboardBindings } from '../../hooks/useSoundboardBindings';

interface TriggerBindingProps {
  /** A trigger position (0-based) or a soundboard group. */
  target: { position: number } | { group: SoundboardGroup };
  bindings: SoundboardBindings;
  /** The editor's `useKeybindConflicts` and `useMidiConflicts`, so each runs once per editor, not per row. */
  conflictFor: (id: string) => string | undefined;
  midiConflictFor: (id: string) => string | undefined;
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  midiAvailable: boolean;
  disabled: boolean;
  /** The sounds manager's narrow column. */
  compact?: boolean;
}

/**
 * One soundboard trigger's key and MIDI note, each with its conflict warning:
 * the control both binding editors draw for every position and group.
 */
export function TriggerBinding({
  target,
  bindings,
  conflictFor,
  midiConflictFor,
  learnTarget,
  onChangeLearnTarget,
  midiAvailable,
  disabled,
  compact = false,
}: TriggerBindingProps): React.JSX.Element {
  const binding =
    'position' in target
      ? {
          id: positionId(target.position),
          keyLabel: `Position ${target.position + 1} keybind`,
          noteLabel: `position ${target.position + 1}`,
          key: bindings.hotkeys[target.position] ?? '',
          note: bindings.midiNotes[target.position],
          setKey: (key: string) => bindings.setKeyAt(target.position, key),
          setNote: (note: number | null) => bindings.setNoteAt(target.position, note),
        }
      : {
          id: groupId(target.group.id),
          keyLabel: `${target.group.name} keybind`,
          noteLabel: `"${target.group.name}"`,
          key: bindings.groupHotkeys[target.group.id] ?? '',
          note: bindings.groupMidiNotes[target.group.id],
          setKey: (key: string) => bindings.setGroupKey(target.group.id, key),
          setNote: (note: number | null) => bindings.setGroupNote(target.group.id, note),
        };
  const key = (
    <KeybindRow
      value={binding.key}
      onChange={binding.setKey}
      clearLabel={binding.keyLabel}
      disabled={disabled}
      conflict={conflictFor(binding.id)}
    />
  );
  return (
    <>
      {compact ? <div className="soundboard-manager__keybind">{key}</div> : key}
      <MidiLearnControl
        bindingId={binding.id}
        label={binding.noteLabel}
        note={binding.note}
        onChangeNote={binding.setNote}
        learnTarget={learnTarget}
        onChangeLearnTarget={onChangeLearnTarget}
        available={midiAvailable}
        disabled={disabled}
        compact={compact}
        conflict={midiConflictFor(binding.id)}
      />
    </>
  );
}
