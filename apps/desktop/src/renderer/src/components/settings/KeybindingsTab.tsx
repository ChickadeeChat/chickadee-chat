import { useSetting } from '../../hooks/useSetting';
import { ChatKeybindsCard, VideoKeybindsCard, VoiceKeybindsCard } from './KeybindCards';
import { MidiToggle } from './MidiToggle';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SoundboardGlobalToggle } from './SoundboardGlobalToggle';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';
import { useJump } from './settingsJump';

export function KeybindingsTab(): React.JSX.Element {
  const jumpTo = useJump();
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');

  return (
    <>
      <VoiceKeybindsCard id="section-kb-voice" wide />

      <VideoKeybindsCard id="section-kb-video" />

      <ChatKeybindsCard id="section-kb-chat" />

      <SettingsCardStack>
        <SettingsCard id="section-kb-window">
          <BindingRow row={ROWS.compactModeKey} />
        </SettingsCard>

        <SettingsCard id="section-kb-midi">
          <MidiToggle />
        </SettingsCard>
      </SettingsCardStack>

      <SettingsCard id="section-kb-soundboard">
        <BindingRow row={ROWS.soundboardPanelKey} disabled={!soundboardEnabled} />
        <BindingRow row={ROWS.soundboardStopKey} disabled={!soundboardEnabled} />
        <BindingRow row={ROWS.soundboardMuteKey} disabled={!soundboardEnabled} />

        <SoundboardGlobalToggle disabled={!soundboardEnabled} />

        <SettingsRow
          label="Trigger positions and groups"
          hint="Keys and MIDI notes for soundboard positions and groups."
          disabled={!soundboardEnabled || !soundboardCustomEnabled}
        >
          <button
            type="button"
            className="seg-btn"
            onClick={() => jumpTo({ tab: 'soundboard', section: 'section-soundboard-positions' })}
          >
            Edit in Soundboard
          </button>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="section-kb-builtin" wide>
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
      </SettingsCard>
    </>
  );
}
