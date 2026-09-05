import { CHAT_FONT_SIZES } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { KeybindRow } from '../KeybindRow';
import { VOICE_CATEGORIES } from '../../lib/voices';
import { previewVoice } from '../../lib/tts';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { EmojiListManager } from './EmojiListManager';
import { ChatHistoryRow } from './ChatHistoryRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type ChatTabProps = Pick<
  SettingsModalProps,
  | 'chatHistoryPersist' | 'onChangeChatHistoryPersist' | 'onClearChatHistory'
  | 'chatTtsEnabled' | 'onChangeChatTtsEnabled'
  | 'voicePreference' | 'onChangeVoicePreference'
>;

export function ChatTab({
  chatHistoryPersist,
  onChangeChatHistoryPersist,
  onClearChatHistory,
  chatTtsEnabled,
  onChangeChatTtsEnabled,
  voicePreference,
  onChangeVoicePreference,
}: ChatTabProps): React.JSX.Element {
  const [chatEnabled, onChangeChatEnabled] = useSetting('chatEnabled');
  const [chatFontSize, onChangeChatFontSize] = useSetting('chatFontSize');
  const [chatPanelKey, onChangeChatPanelKey] = useSetting('chatPanelKey');
  const [chatShowAvatars, onChangeChatShowAvatars] = useSetting('chatShowAvatars');
  const [chatTtsSpeakName, onChangeChatTtsSpeakName] = useSetting('chatTtsSpeakName');
  const [chatTtsSpeakOwnMessages, onChangeChatTtsSpeakOwnMessages] = useSetting('chatTtsSpeakOwnMessages');
  const [chatTtsSpeakWhenFocused, onChangeChatTtsSpeakWhenFocused] = useSetting('chatTtsSpeakWhenFocused');
  const [ttsStopKey, onChangeTtsStopKey] = useSetting('ttsStopKey');
  const [ttsToggleKey, onChangeTtsToggleKey] = useSetting('ttsToggleKey');
  const [customEmojis, setCustomEmojis] = useSetting('customEmojis');
  const conflictFor = useKeybindConflicts();

  return (
    <>
      <SettingsSection id="section-chat-settings" title="Chat" />

      <ToggleRow
        label="Enable Chat"
        hint="Take part in room text chat. Off removes the Chat button from the title bar and drops incoming messages entirely (no logs, unread badges, notifications, or read-aloud). Reactions are a separate setting and keep working."
        value={chatEnabled}
        onChange={onChangeChatEnabled}
      />

      <SliderRow
        label="Chat Font Size"
        hint={<>Size of chat message text, and of the box you type it in. <strong>Currently {chatFontSize}px.</strong></>}
        disabled={!chatEnabled}
        slider={{
          value: chatFontSize,
          onChange: onChangeChatFontSize,
          snapValues: CHAT_FONT_SIZES,
          labels: [
            { value: 12, text: '12px' },
            { value: 14, text: '14px' },
            { value: 16, text: '16px' },
            { value: 20, text: '20px' },
            { value: 24, text: '24px' },
          ],
          defaultValue: DEFAULTS.chatFontSize,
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
        hint="Save messages across room switches and restarts."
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
        <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" disabled={!chatEnabled} conflict={conflictFor('chatPanelKey')} />
      </SettingsRow>
      <SettingsRow label="TTS Toggle Key" hint={'Toggle the "Read messages aloud" setting.'} disabled={!chatEnabled}>
        <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" disabled={!chatEnabled} conflict={conflictFor('ttsToggleKey')} />
      </SettingsRow>
      <SettingsRow label="TTS Stop Key" hint="Immediately stop reading the current message." disabled={!chatEnabled}>
        <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" disabled={!chatEnabled} conflict={conflictFor('ttsStopKey')} />
      </SettingsRow>
    </>
  );
}
