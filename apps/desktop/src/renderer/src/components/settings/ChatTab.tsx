import { CHAT_FONT_SIZES } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { VOICE_GROUPS } from '../../lib/voices';
import { previewVoice } from '../../lib/tts';
import { useSetting } from '../../hooks/useSetting';
import { EmojiListManager } from './EmojiListManager';
import { ChatHistoryRow } from './ChatHistoryRow';
import { ChatImageStorageRow } from './ChatImageStorageRow';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { ChatKeybindsCard } from './KeybindCards';
import { ROWS } from './settingsRows';
interface ChatTabProps {
  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
}

export function ChatTab({
  onClearChatHistory,
}: ChatTabProps): React.JSX.Element {
  const [chatEnabled] = useSetting('chatEnabled');
  const [voicePreference, onChangeVoicePreference] = useSetting('voicePreference');
  const [chatFontSize] = useSetting('chatFontSize');
  const [chatHistoryPersist] = useSetting('chatHistoryPersist');
  const [chatTtsEnabled] = useSetting('chatTtsEnabled');
  const [whispersEnabled] = useSetting('whispersEnabled');
  const [customEmojis, setCustomEmojis] = useSetting('customEmojis');
  const ttsOff = !chatEnabled || !chatTtsEnabled;

  return (
    <>
      <SettingsCard id="section-chat-settings">
        <ToggleRow
          row={ROWS.chatEnabled}
        />

        <SegmentedRow
          row={ROWS.spaceChatInCall}
          disabled={!chatEnabled}
          options={[
            { value: 'mentions', label: 'Mentions only' },
            { value: 'all', label: 'Every message' },
          ]}
        />

        <SliderRow
          row={ROWS.chatFontSize}
          hint={<>{ROWS.chatFontSize.hint} <strong>Currently {chatFontSize}px.</strong></>}
          disabled={!chatEnabled}
          slider={{
            snapValues: CHAT_FONT_SIZES,
            labels: [
              { value: 12, text: '12px' },
              { value: 14, text: '14px' },
              { value: 16, text: '16px' },
              { value: 20, text: '20px' },
              { value: 24, text: '24px' },
            ],
          }}
        />

        <ToggleRow
          row={ROWS.chatShowAvatars}
          disabled={!chatEnabled}
        />

        <ToggleRow
          row={ROWS.chatSpellCheck}
          disabled={!chatEnabled}
        />
      </SettingsCard>

      <SettingsCard id="section-chat-whispers">
        <ToggleRow
          row={ROWS.whispersEnabled}
          disabled={!chatEnabled}
        />

        <ToggleRow
          row={ROWS.whisperPreviews}
          disabled={!chatEnabled || !whispersEnabled}
        />
      </SettingsCard>

      <SettingsCard id="section-chat-tts">
        <ToggleRow
          row={ROWS.chatTtsEnabled}
          disabled={!chatEnabled}
        />

        <ToggleRow
          row={ROWS.chatTtsSpeakOwnMessages}
          disabled={ttsOff}
        />

        <ToggleRow
          row={ROWS.chatTtsSpeakWhenFocused}
          disabled={ttsOff}
        />

        <ToggleRow
          row={ROWS.chatTtsSpeakName}
          disabled={ttsOff}
        />

        <SettingsRow row={ROWS.voicePreference} disabled={ttsOff}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <CustomSelect
              value={voicePreference}
              onChange={onChangeVoicePreference}
              options={[
                { value: '', label: 'System Default' },
                ...VOICE_GROUPS.map((c) => ({ value: c.id, label: c.label })),
              ]}
              className="settings-device-select"
            />
            <button className="seg-btn" onClick={() => previewVoice(voicePreference)}>
              Test
            </button>
          </div>
        </SettingsRow>
      </SettingsCard>

      <SettingsCardStack>
        <SettingsCard id="section-chat-images">
          <SegmentedRow
            row={ROWS.chatImageDownload}
            disabled={!chatEnabled}
            options={[
              { value: 'auto', label: 'Automatically' },
              { value: 'manual', label: 'On click' },
              { value: 'off', label: 'Never' },
            ]}
          />

          <ChatImageStorageRow disabled={!chatEnabled} />
        </SettingsCard>

        <SettingsCard id="section-chat-emojis">
          <SettingsRow row={ROWS.customEmojis}>
            <EmojiListManager
              emojis={customEmojis}
              onChange={setCustomEmojis}
              max={24}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsCardStack>

      <SettingsCardStack>
        <SettingsCard id="section-chat-history">
          <ToggleRow
            row={ROWS.chatHistoryPersist}
            disabled={!chatEnabled}
          />

          <ToggleRow
            row={ROWS.whisperHistoryPersist}
            disabled={!chatEnabled || !chatHistoryPersist || !whispersEnabled}
          />

          <ChatHistoryRow disabled={!chatEnabled || !chatHistoryPersist} onCleared={onClearChatHistory} />
        </SettingsCard>

        <ChatKeybindsCard id="section-chat-keybindings" />
      </SettingsCardStack>
    </>
  );
}
