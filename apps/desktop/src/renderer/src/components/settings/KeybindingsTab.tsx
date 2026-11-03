import { useSetting } from '../../hooks/useSetting';
import { ChatKeybindsCard, TtsKeybindsCard, VideoKeybindsCard, VoiceKeybindsCard } from './KeybindCards';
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

      <SettingsCardStack>
        <ChatKeybindsCard id="section-kb-chat" />
        <TtsKeybindsCard id="section-kb-tts" />
      </SettingsCardStack>

      <SettingsCardStack>
        <SettingsCard id="section-kb-window">
          <BindingRow row={ROWS.compactModeKey} />
          <BindingRow row={ROWS.dndKey} />
        </SettingsCard>

        <SettingsCard id="section-kb-midi">
          <MidiToggle />
        </SettingsCard>
      </SettingsCardStack>

      <SettingsCard id="section-kb-soundboard">
        <BindingRow row={ROWS.soundboardPanelKey} />
        <BindingRow row={ROWS.soundboardStopKey} />
        <BindingRow row={ROWS.soundboardMuteKey} />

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
        {[
          ROWS.shortcutSettings,
          ROWS.shortcutFocusChat,
          ROWS.shortcutChatSearch,
          ROWS.shortcutSendMessage,
          ROWS.shortcutNewLine,
          ROWS.shortcutMention,
          ROWS.shortcutFillScreen,
          ROWS.shortcutClose,
        ].map((row) => (
          <SettingsRow key={row.id} row={row}>
            <div className="keybind-row">
              <span className="seg-btn rebind rebind--readonly">{row.shortcut}</span>
            </div>
          </SettingsRow>
        ))}
      </SettingsCard>
    </>
  );
}
