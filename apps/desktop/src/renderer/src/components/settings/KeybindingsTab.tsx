import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import type { KeybindSettingKey } from '../../lib/keybindConflicts';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { SoundboardPositionsSection } from './SoundboardPositionsSection';
import type { SettingsModalProps } from './types';
import { ROWS } from './settingsRows';

type KeybindingsTabProps = Pick<
  SettingsModalProps,
  'midiAvailable' | 'midiDeviceCount' | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
>;

const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

export function KeybindingsTab({
  midiAvailable,
  midiDeviceCount,
  midiLearnTarget,
  onChangeMidiLearnTarget,
}: KeybindingsTabProps): React.JSX.Element {
  const bindings = useSoundboardBindings();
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
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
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
    ? undefined
    : midiAvailable
      ? `${midiDeviceCount} device${midiDeviceCount === 1 ? '' : 's'} connected.`
      : 'MIDI is unavailable in this environment.';

  return (
    <>
      <SettingsSection id="section-kb-midi" />

      <ToggleRow row={ROWS.midiEnabled} hint={midiHint} value={midiEnabled} onChange={onChangeMidiEnabled} />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-voice" />

      <SegmentedRow
        row={ROWS.muteMode}
        value={muteMode}
        onChange={onChangeMuteMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        row={ROWS.deafenMode}
        value={deafenMode}
        onChange={onChangeDeafenMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        row={ROWS.pttMode}
        value={pttMode}
        onChange={onChangePttMode}
        options={HOLD_TOGGLE}
      />

      <SettingsRow row={ROWS.muteKey}>
        <div className="kb-position-row">
          <KeybindRow value={muteKey} onChange={onChangeMuteKey} clearLabel="Mute keybind" conflict={conflictFor('muteKey')} />
          {midiFor('muteKey', 'mute')}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.deafenKey}>
        <div className="kb-position-row">
          <KeybindRow value={deafenKey} onChange={onChangeDeafenKey} clearLabel="Deafen keybind" conflict={conflictFor('deafenKey')} />
          {midiFor('deafenKey', 'deafen')}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.pushToTalkKey}>
        <div className="kb-position-row">
          <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" conflict={conflictFor('pushToTalkKey')} />
          {midiFor('pushToTalkKey', 'push-to-talk')}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.leaveRoomKey}>
        <div className="kb-position-row">
          <KeybindRow value={leaveRoomKey} onChange={onChangeLeaveRoomKey} clearLabel="Leave room keybind" conflict={conflictFor('leaveRoomKey')} />
          {midiFor('leaveRoomKey', 'leave room')}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-video" />

      <SettingsRow row={ROWS.cameraKey}>
        <div className="kb-position-row">
          <KeybindRow value={cameraKey} onChange={onChangeCameraKey} clearLabel="Camera keybind" conflict={conflictFor('cameraKey')} />
          {midiFor('cameraKey', 'the camera')}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.screenShareKey}>
        <div className="kb-position-row">
          <KeybindRow value={screenShareKey} onChange={onChangeScreenShareKey} clearLabel="Screen Share keybind" conflict={conflictFor('screenShareKey')} />
          {midiFor('screenShareKey', 'screen share')}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-chat" />

      <SettingsRow row={ROWS.chatPanelKey} disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" disabled={!chatEnabled} conflict={conflictFor('chatPanelKey')} />
          {midiFor('chatPanelKey', 'the chat panel', !chatEnabled)}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.ttsToggleKey} disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" disabled={!chatEnabled} conflict={conflictFor('ttsToggleKey')} />
          {midiFor('ttsToggleKey', 'TTS', !chatEnabled)}
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.ttsStopKey} disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" disabled={!chatEnabled} conflict={conflictFor('ttsStopKey')} />
          {midiFor('ttsStopKey', 'stopping TTS', !chatEnabled)}
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-window" />

      <SettingsRow row={ROWS.compactModeKey}>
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
        hotkeys={bindings.hotkeys}
        onChangeHotkeys={bindings.setHotkeys}
        midiNotes={bindings.midiNotes}
        onChangeMidiNotes={bindings.setMidiNotes}
        groupHotkeys={bindings.groupHotkeys}
        onChangeGroupHotkeys={bindings.setGroupHotkeys}
        groupMidiNotes={bindings.groupMidiNotes}
        onChangeGroupMidiNotes={bindings.setGroupMidiNotes}
        midiAvailable={midiAvailable}
        learnTarget={midiLearnTarget}
        onChangeLearnTarget={onChangeMidiLearnTarget}
        disabled={!soundboardEnabled || !soundboardCustomEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-builtin" />

      <SettingsRow row={ROWS.shortcutChatSearch}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Ctrl+F</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutClose}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Escape</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutSendMessage}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutNewLine}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Shift+Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutMention}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Tab / Enter</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutFocusChat}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">/</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutSettings}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">Ctrl+,</span>
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.shortcutFillScreen}>
        <div className="keybind-row">
          <span className="rebind rebind--readonly">F / F11</span>
        </div>
      </SettingsRow>
    </>
  );
}
