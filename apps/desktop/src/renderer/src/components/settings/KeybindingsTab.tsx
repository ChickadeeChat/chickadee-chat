import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import type { KeybindSettingKey } from '../../lib/keybindConflicts';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { SoundboardPositionsSection } from './SoundboardPositionsSection';
import type { SettingsModalProps } from './types';

type KeybindingsTabProps = Pick<
  SettingsModalProps,
  | 'soundboardHotkeys' | 'onChangeSoundboardHotkeys'
  | 'soundboardMidiNotes' | 'onChangeSoundboardMidiNotes'
  | 'soundboardGroupHotkeys' | 'onChangeSoundboardGroupHotkeys'
  | 'soundboardGroupMidiNotes' | 'onChangeSoundboardGroupMidiNotes'
  | 'soundboardGroups'
  | 'midiAvailable' | 'midiDeviceCount'
  | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
  | 'soundboardActiveOwnClips'
>;

const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

export function KeybindingsTab({
  soundboardHotkeys,
  onChangeSoundboardHotkeys,
  soundboardMidiNotes,
  onChangeSoundboardMidiNotes,
  soundboardGroupHotkeys,
  onChangeSoundboardGroupHotkeys,
  soundboardGroupMidiNotes,
  onChangeSoundboardGroupMidiNotes,
  soundboardGroups,
  midiAvailable,
  midiDeviceCount,
  midiLearnTarget,
  onChangeMidiLearnTarget,
  soundboardActiveOwnClips,
}: KeybindingsTabProps): React.JSX.Element {
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [chatEnabled] = useSetting('chatEnabled');
  const [cameraKey, onChangeCameraKey] = useSetting('cameraKey');
  const [chatPanelKey, onChangeChatPanelKey] = useSetting('chatPanelKey');
  const [deafenKey, onChangeDeafenKey] = useSetting('deafenKey');
  const [deafenMode, onChangeDeafenMode] = useSetting('deafenMode');
  const [muteKey, onChangeMuteKey] = useSetting('muteKey');
  const [muteMode, onChangeMuteMode] = useSetting('muteMode');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [pushToTalkKey, onChangePushToTalkKey] = useSetting('pushToTalkKey');
  const [screenShareKey, onChangeScreenShareKey] = useSetting('screenShareKey');
  const [soundboardPanelKey, onChangeSoundboardPanelKey] = useSetting('soundboardPanelKey');
  const [ttsStopKey, onChangeTtsStopKey] = useSetting('ttsStopKey');
  const [ttsToggleKey, onChangeTtsToggleKey] = useSetting('ttsToggleKey');
  const [leaveRoomKey, onChangeLeaveRoomKey] = useSetting('leaveRoomKey');
  const [compactModeKey, onChangeCompactModeKey] = useSetting('compactModeKey');
  const conflictFor = useKeybindConflicts(soundboardGroups);
  const midiConflictFor = useMidiConflicts(soundboardGroups);
  const [midiEnabled, onChangeMidiEnabled] = useSetting('midiEnabled');

  /** Every action row is a key editor plus, when MIDI is on, a Learn for the same action. */
  const midiFor = (bindingId: KeybindSettingKey, label: string, disabled = false): React.JSX.Element => (
    <MidiLearnControl
      bindingId={bindingId}
      label={label}
      learnTarget={midiLearnTarget}
      onChangeLearnTarget={onChangeMidiLearnTarget}
      available={midiAvailable}
      disabled={disabled}
      conflict={midiConflictFor(bindingId)}
    />
  );

  const midiHint = !midiEnabled
    ? 'Use a MIDI controller for keybinds across the app.'
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected.`
      : 'MIDI is unavailable in this environment.';

  return (
    <>
      <SettingsSection id="section-kb-midi" title="MIDI" />

      <ToggleRow label="MIDI input" hint={midiHint} value={midiEnabled} onChange={onChangeMidiEnabled} />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-voice" title="Voice & Audio" />

      <SegmentedRow
        label="Mute mode"
        hint="Hold: muted while pressed. Toggle: press to mute/unmute."
        value={muteMode}
        onChange={onChangeMuteMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        label="Deafen mode"
        hint="Hold: deafened while pressed. Toggle: press to deafen/undeafen."
        value={deafenMode}
        onChange={onChangeDeafenMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        label="Push-to-talk mode"
        hint="Hold: live while pressed. Toggle: press to mute/unmute."
        value={pttMode}
        onChange={onChangePttMode}
        options={HOLD_TOGGLE}
      />

      <SettingsRow label="Mute key">
        <div className="kb-position-row">
          <KeybindRow value={muteKey} onChange={onChangeMuteKey} clearLabel="Mute keybind" conflict={conflictFor('muteKey')} />
          {midiFor('muteKey', 'mute')}
        </div>
      </SettingsRow>
      <SettingsRow label="Deafen key">
        <div className="kb-position-row">
          <KeybindRow value={deafenKey} onChange={onChangeDeafenKey} clearLabel="Deafen keybind" conflict={conflictFor('deafenKey')} />
          {midiFor('deafenKey', 'deafen')}
        </div>
      </SettingsRow>
      <SettingsRow label="Push-to-talk key">
        <div className="kb-position-row">
          <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" conflict={conflictFor('pushToTalkKey')} />
          {midiFor('pushToTalkKey', 'push-to-talk')}
        </div>
      </SettingsRow>
      <SettingsRow label="Leave Room Key" hint="System-wide hotkey to disconnect from the active room.">
        <div className="kb-position-row">
          <KeybindRow value={leaveRoomKey} onChange={onChangeLeaveRoomKey} clearLabel="Leave room keybind" conflict={conflictFor('leaveRoomKey')} />
          {midiFor('leaveRoomKey', 'leave room')}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-video" title="Video" />

      <SettingsRow label="Camera Toggle Key">
        <div className="kb-position-row">
          <KeybindRow value={cameraKey} onChange={onChangeCameraKey} clearLabel="Camera keybind" conflict={conflictFor('cameraKey')} />
          {midiFor('cameraKey', 'the camera')}
        </div>
      </SettingsRow>
      <SettingsRow label="Screen Share Toggle Key">
        <div className="kb-position-row">
          <KeybindRow value={screenShareKey} onChange={onChangeScreenShareKey} clearLabel="Screen Share keybind" conflict={conflictFor('screenShareKey')} />
          {midiFor('screenShareKey', 'screen share')}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-chat" title="Chat" />

      <SettingsRow label="Chat Panel Key" hint="Toggle the chat panel visibility." disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" disabled={!chatEnabled} conflict={conflictFor('chatPanelKey')} />
          {midiFor('chatPanelKey', 'the chat panel', !chatEnabled)}
        </div>
      </SettingsRow>
      <SettingsRow label="TTS Toggle Key" hint="Toggle reading messages aloud." disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" disabled={!chatEnabled} conflict={conflictFor('ttsToggleKey')} />
          {midiFor('ttsToggleKey', 'TTS', !chatEnabled)}
        </div>
      </SettingsRow>
      <SettingsRow label="TTS Stop Key" hint="Immediately stop reading the current message." disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" disabled={!chatEnabled} conflict={conflictFor('ttsStopKey')} />
          {midiFor('ttsStopKey', 'stopping TTS', !chatEnabled)}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-window" title="Window" />

      <SettingsRow label="Compact Mode Key" hint="System-wide hotkey to toggle compact dock mode.">
        <div className="kb-position-row">
          <KeybindRow value={compactModeKey} onChange={onChangeCompactModeKey} clearLabel="Compact mode keybind" conflict={conflictFor('compactModeKey')} />
          {midiFor('compactModeKey', 'compact mode')}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />

      <SoundboardPositionsSection
        soundboardPanelKey={soundboardPanelKey}
        onChangeSoundboardPanelKey={onChangeSoundboardPanelKey}
        soundboardEnabled={soundboardEnabled}
        hotkeys={soundboardHotkeys}
        onChangeHotkeys={onChangeSoundboardHotkeys}
        midiNotes={soundboardMidiNotes}
        onChangeMidiNotes={onChangeSoundboardMidiNotes}
        groups={soundboardGroups}
        groupHotkeys={soundboardGroupHotkeys}
        onChangeGroupHotkeys={onChangeSoundboardGroupHotkeys}
        groupMidiNotes={soundboardGroupMidiNotes}
        onChangeGroupMidiNotes={onChangeSoundboardGroupMidiNotes}
        midiAvailable={midiAvailable}
        learnTarget={midiLearnTarget}
        onChangeLearnTarget={onChangeMidiLearnTarget}
        activeOwnClips={soundboardActiveOwnClips}
        disabled={!soundboardEnabled || !soundboardCustomEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-builtin" title="Built-in Shortcuts" />

      <SettingsRow label="Chat search" hint="Toggle search in the chat panel.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Ctrl+F</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Close or cancel" hint="Close an open modal, menu, or lightbox, or exit fill-screen.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Escape</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Send chat message" hint="Send the typed message in chat.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow label="New line in chat" hint="Insert a line break without sending.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Shift+Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Mention autocomplete" hint="Navigate and select user mentions in chat.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Tab / Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Focus chat input" hint="Focus the chat composer and open chat panel.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">/</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Open or close Settings" hint="Open or close the settings modal.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Ctrl+,</span>
        </div>
      </SettingsRow>
      <SettingsRow label="Toggle fill-screen" hint="Toggle fill-screen when watching a stream.">
        <div className="keybind-row">
          <span className="rebind rebind--readonly">F / F11</span>
        </div>
      </SettingsRow>
    </>
  );
}
