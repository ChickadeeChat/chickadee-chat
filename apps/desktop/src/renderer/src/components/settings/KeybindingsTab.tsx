import { useMidiLearn } from '../../hooks/useMidiLearn';
import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';
import type { TabId } from './types';

const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

export function KeybindingsTab({
  onJump,
}: {
  /** Switch to another settings tab and scroll to one of its sections. */
  onJump: (tab: TabId, sectionId: string) => void;
}): React.JSX.Element {
  const midiAvailable = useMidiLearn((m) => m.available);
  const midiDeviceCount = useMidiLearn((m) => m.deviceCount);
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [chatEnabled] = useSetting('chatEnabled');
  const [deafenMode, onChangeDeafenMode] = useSetting('deafenMode');
  const [muteMode, onChangeMuteMode] = useSetting('muteMode');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [midiEnabled, onChangeMidiEnabled] = useSetting('midiEnabled');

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

      <BindingRow row={ROWS.muteKey} />
      <BindingRow row={ROWS.deafenKey} />
      <BindingRow row={ROWS.pushToTalkKey} />
      <BindingRow row={ROWS.leaveRoomKey} />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-video" />

      <BindingRow row={ROWS.cameraKey} />
      <BindingRow row={ROWS.screenShareKey} />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-chat" />

      <BindingRow row={ROWS.chatPanelKey} disabled={!chatEnabled} />
      <BindingRow row={ROWS.ttsToggleKey} disabled={!chatEnabled} />
      <BindingRow row={ROWS.ttsStopKey} disabled={!chatEnabled} />

      <hr className="settings-divider" />
      <SettingsSection id="section-kb-window" />

      <BindingRow row={ROWS.compactModeKey} />

      <hr className="settings-divider" />

      <SettingsSection id="section-kb-soundboard" />

      <BindingRow row={ROWS.soundboardPanelKey} disabled={!soundboardEnabled} />

      <SoundboardGlobalToggle disabled={!soundboardEnabled || !soundboardCustomEnabled} />

      <SettingsRow
        label="Trigger positions and groups"
        hint="Keys and MIDI notes for soundboard positions and groups."
        disabled={!soundboardEnabled || !soundboardCustomEnabled}
      >
        <button
          type="button"
          className="seg-btn"
          onClick={() => onJump('soundboard', 'section-soundboard-positions')}
        >
          Edit in Soundboard
        </button>
      </SettingsRow>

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
