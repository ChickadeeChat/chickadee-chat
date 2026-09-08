import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useSetting } from '../../hooks/useSetting';
import { KeybindRow } from '../KeybindRow';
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
  | 'midiLearnPosition' | 'onChangeMidiLearnPosition'
  | 'midiLearnGroup' | 'onChangeMidiLearnGroup'
  | 'soundboardPanelMidiNote' | 'onChangeSoundboardPanelMidiNote'
  | 'midiLearnPanel' | 'onChangeMidiLearnPanel'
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
  midiLearnPosition,
  onChangeMidiLearnPosition,
  midiLearnGroup,
  onChangeMidiLearnGroup,
  soundboardPanelMidiNote,
  onChangeSoundboardPanelMidiNote,
  midiLearnPanel,
  onChangeMidiLearnPanel,
  soundboardActiveOwnClips,
}: KeybindingsTabProps): React.JSX.Element {
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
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
  const conflictFor = useKeybindConflicts(soundboardGroups);
  return (
    <>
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
        <KeybindRow value={muteKey} onChange={onChangeMuteKey} clearLabel="Mute keybind" conflict={conflictFor('muteKey')} />
      </SettingsRow>
      <SettingsRow label="Deafen key">
        <KeybindRow value={deafenKey} onChange={onChangeDeafenKey} clearLabel="Deafen keybind" conflict={conflictFor('deafenKey')} />
      </SettingsRow>
      <SettingsRow label="Push-to-talk key">
        <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" conflict={conflictFor('pushToTalkKey')} />
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-video" title="Video" />

      <SettingsRow label="Camera Toggle Key">
        <KeybindRow value={cameraKey} onChange={onChangeCameraKey} clearLabel="Camera keybind" conflict={conflictFor('cameraKey')} />
      </SettingsRow>
      <SettingsRow label="Screen Share Toggle Key">
        <KeybindRow value={screenShareKey} onChange={onChangeScreenShareKey} clearLabel="Screen Share keybind" conflict={conflictFor('screenShareKey')} />
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-chat" title="Chat" />

      <SettingsRow label="Chat Panel Key">
        <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" conflict={conflictFor('chatPanelKey')} />
      </SettingsRow>
      <SettingsRow label="TTS Toggle Key">
        <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" conflict={conflictFor('ttsToggleKey')} />
      </SettingsRow>
      <SettingsRow label="TTS Stop Key">
        <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" conflict={conflictFor('ttsStopKey')} />
      </SettingsRow>

      <hr className="settings-divider" />

      <SoundboardPositionsSection
        soundboardPanelKey={soundboardPanelKey}
        onChangeSoundboardPanelKey={onChangeSoundboardPanelKey}
        panelMidiNote={soundboardPanelMidiNote}
        onChangePanelMidiNote={onChangeSoundboardPanelMidiNote}
        learnPanel={midiLearnPanel}
        onChangeLearnPanel={onChangeMidiLearnPanel}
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
        midiDeviceCount={midiDeviceCount}
        learnPosition={midiLearnPosition}
        onChangeLearnPosition={onChangeMidiLearnPosition}
        learnGroup={midiLearnGroup}
        onChangeLearnGroup={onChangeMidiLearnGroup}
        activeOwnClips={soundboardActiveOwnClips}
        disabled={!soundboardEnabled || !soundboardCustomEnabled}
      />
    </>
  );
}
