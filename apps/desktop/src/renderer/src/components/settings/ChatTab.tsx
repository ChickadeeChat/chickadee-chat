import { CustomSelect } from '../CustomSelect';
import { KeybindRow } from '../KeybindRow';
import { VOICE_CATEGORIES } from '../../lib/voices';
import { previewVoice } from '../../lib/tts';
import { store } from '../../lib/settings';
import { usePersistedState } from '../../hooks/usePersistedState';
import { EmojiListManager } from './EmojiListManager';
import { ChatHistoryRow } from './ChatHistoryRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type ChatTabProps = Pick<
  SettingsModalProps,
  | 'chatEnabled' | 'onChangeChatEnabled'
  | 'chatFontScale' | 'onChangeChatFontScale'
  | 'chatShowAvatars' | 'onChangeChatShowAvatars'
  | 'chatHistoryPersist' | 'onChangeChatHistoryPersist' | 'onClearChatHistory'
  | 'chatTtsEnabled' | 'onChangeChatTtsEnabled'
  | 'chatTtsSpeakName' | 'onChangeChatTtsSpeakName'
  | 'chatTtsSpeakOwnMessages' | 'onChangeChatTtsSpeakOwnMessages'
  | 'chatTtsSpeakWhenFocused' | 'onChangeChatTtsSpeakWhenFocused'
  | 'voicePreference' | 'onChangeVoicePreference'
  | 'chatPanelKey' | 'onChangeChatPanelKey'
  | 'ttsToggleKey' | 'onChangeTtsToggleKey'
  | 'ttsStopKey' | 'onChangeTtsStopKey'
>;

export function ChatTab({
  chatEnabled,
  onChangeChatEnabled,
  chatFontScale,
  onChangeChatFontScale,
  chatShowAvatars,
  onChangeChatShowAvatars,
  chatHistoryPersist,
  onChangeChatHistoryPersist,
  onClearChatHistory,
  chatTtsEnabled,
  onChangeChatTtsEnabled,
  chatTtsSpeakName,
  onChangeChatTtsSpeakName,
  chatTtsSpeakOwnMessages,
  onChangeChatTtsSpeakOwnMessages,
  chatTtsSpeakWhenFocused,
  onChangeChatTtsSpeakWhenFocused,
  voicePreference,
  onChangeVoicePreference,
  chatPanelKey,
  onChangeChatPanelKey,
  ttsToggleKey,
  onChangeTtsToggleKey,
  ttsStopKey,
  onChangeTtsStopKey,
}: ChatTabProps): React.JSX.Element {
  const [customEmojis, setCustomEmojis] = usePersistedState(store.getCustomEmojis, store.setCustomEmojis);

  return (
    <>
      <SettingsSection id="section-chat-settings" title="Chat" />

      <ToggleRow
        label="Enable Chat"
        hint="Take part in room text chat. Off removes the Chat button from the title bar and drops incoming messages entirely — no log, no unread badge, no notifications, no read-aloud. Reactions are a separate setting and keep working."
        value={chatEnabled}
        onChange={onChangeChatEnabled}
      />

      <SliderRow
        label="Chat Font Scale"
        hint="Chat message text size."
        constrained
        disabled={!chatEnabled}
        slider={{
          min: 0.5,
          max: 2.0,
          step: 0.1,
          value: chatFontScale,
          onChange: onChangeChatFontScale,
          markers: [0.5, 1.0, 1.5, 2.0],
          labels: [
            { value: 0.5, text: '50%' },
            { value: 1.0, text: '100% (Default)' },
            { value: 1.5, text: '150%' },
            { value: 2.0, text: '200%' },
          ],
          snapThreshold: 0.08,
          commitOnRelease: false,
        }}
      />

      <ToggleRow
        label="Show avatars"
        hint="Show a small avatar beside each group of messages. Off reclaims the gutter on a narrow panel."
        value={chatShowAvatars}
        onChange={onChangeChatShowAvatars}
        disabled={!chatEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-emojis" title="Emojis" />

      <SettingsRow label="Favorite Emojis" hint="Custom emojis pinned to the top of your emoji picker.">
        <EmojiListManager
          emojis={customEmojis}
          onChange={setCustomEmojis}
          max={24}
          hint="Pick up to 24 favorite emojis pinned to the top of your emoji menu."
        />
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-history" title="History" />

      <ToggleRow
        label="Keep chat history"
        hint="Messages stay in the panel after switching rooms and restarting the app. Turning this off also erases what's already saved."
        value={chatHistoryPersist}
        onChange={onChangeChatHistoryPersist}
        disabled={!chatEnabled}
      />

      <ChatHistoryRow disabled={!chatEnabled || !chatHistoryPersist} onCleared={onClearChatHistory} />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-tts" title="Text-to-Speech" />

      <ToggleRow
        label="Read messages aloud (Text-to-Speech)"
        hint="Speaks new chat messages aloud."
        value={chatTtsEnabled}
        onChange={onChangeChatTtsEnabled}
        disabled={!chatEnabled}
      />

      {chatEnabled && chatTtsEnabled && (
        <>
          <ToggleRow
            label="Speak own messages"
            hint="Also reads messages you send."
            value={chatTtsSpeakOwnMessages}
            onChange={onChangeChatTtsSpeakOwnMessages}
          />

          <ToggleRow
            label="Speak while focused"
            hint="Otherwise only reads while unfocused."
            value={chatTtsSpeakWhenFocused}
            onChange={onChangeChatTtsSpeakWhenFocused}
          />

          <ToggleRow
            label="Speak sender's name"
            hint={<>Reads &quot;[name] says&quot; before messages.</>}
            value={chatTtsSpeakName}
            onChange={onChangeChatTtsSpeakName}
          />

          <SettingsRow
            label="My chat voice"
            hint="Your voice for others using TTS. Listeners match this to their closest system voice."
          >
            <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
              <CustomSelect
                value={voicePreference}
                onChange={onChangeVoicePreference}
                options={[
                  { value: '', label: 'System Default' },
                  ...VOICE_CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
                ]}
                className="settings-device-select"
              />
              <button className="seg-btn" onClick={() => previewVoice(voicePreference)}>
                Test
              </button>
            </div>
          </SettingsRow>
        </>
      )}

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-keybindings" title="Keybindings" />

      <SettingsRow label="Chat Panel Key" hint="Toggle the chat panel visibility." disabled={!chatEnabled}>
        <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" disabled={!chatEnabled} />
      </SettingsRow>
      <SettingsRow label="TTS Toggle Key" hint={'Toggle the "Read messages aloud" setting.'} disabled={!chatEnabled}>
        <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" disabled={!chatEnabled} />
      </SettingsRow>
      <SettingsRow label="TTS Stop Key" hint="Immediately stop reading the current message." disabled={!chatEnabled}>
        <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" disabled={!chatEnabled} />
      </SettingsRow>
    </>
  );
}
