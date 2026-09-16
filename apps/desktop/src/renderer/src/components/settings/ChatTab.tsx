import { CHAT_FONT_SIZES } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { VOICE_GROUPS } from '../../lib/voices';
import { previewVoice } from '../../lib/tts';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { EmojiListManager } from './EmojiListManager';
import { ChatHistoryRow } from './ChatHistoryRow';
import { ChatImageStorageRow } from './ChatImageStorageRow';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SegmentedRow } from './SegmentedRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type ChatTabProps = Pick<
  SettingsModalProps,
  | 'chatHistoryPersist' | 'onChangeChatHistoryPersist' | 'onClearChatHistory'
  | 'midiAvailable' | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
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
  midiAvailable,
  midiLearnTarget,
  onChangeMidiLearnTarget,
}: ChatTabProps): React.JSX.Element {
  const [chatEnabled, onChangeChatEnabled] = useSetting('chatEnabled');
  const [chatFontSize, onChangeChatFontSize] = useSetting('chatFontSize');
  const [chatPanelKey, onChangeChatPanelKey] = useSetting('chatPanelKey');
  const [chatShowAvatars, onChangeChatShowAvatars] = useSetting('chatShowAvatars');
  const [chatSpellCheck, onChangeChatSpellCheck] = useSetting('chatSpellCheck');
  const [chatImageDownload, onChangeChatImageDownload] = useSetting('chatImageDownload');
  const [chatTtsSpeakName, onChangeChatTtsSpeakName] = useSetting('chatTtsSpeakName');
  const [chatTtsSpeakOwnMessages, onChangeChatTtsSpeakOwnMessages] = useSetting('chatTtsSpeakOwnMessages');
  const [chatTtsSpeakWhenFocused, onChangeChatTtsSpeakWhenFocused] = useSetting('chatTtsSpeakWhenFocused');
  const [ttsStopKey, onChangeTtsStopKey] = useSetting('ttsStopKey');
  const [ttsToggleKey, onChangeTtsToggleKey] = useSetting('ttsToggleKey');
  const [customEmojis, setCustomEmojis] = useSetting('customEmojis');
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();

  return (
    <>
      <SettingsSection id="section-chat-settings" title="Chat" />

      <ToggleRow
        label="Enable Chat"
        hint="Enable room text chat. Disabling hides the chat panel and stops incoming message processing."
        value={chatEnabled}
        onChange={onChangeChatEnabled}
      />

      <SliderRow
        label="Chat Font Size"
        hint={<>Text size for chat messages and the input field. <strong>Currently {chatFontSize}px.</strong></>}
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
        hint="Show avatars beside message groups."
        value={chatShowAvatars}
        onChange={onChangeChatShowAvatars}
        disabled={!chatEnabled}
      />

      <ToggleRow
        label="Spell check"
        hint="Highlight misspelled words in the chat input using your system language dictionary."
        value={chatSpellCheck}
        onChange={onChangeChatSpellCheck}
        disabled={!chatEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-images" title="Images" />

      <SegmentedRow
        label="Download images"
        hint="Images come straight from whoever posted them, so they have to still be in the room."
        value={chatImageDownload}
        onChange={onChangeChatImageDownload}
        disabled={!chatEnabled}
        options={[
          { value: 'auto', label: 'Automatically' },
          { value: 'manual', label: 'On click' },
          { value: 'off', label: 'Never' },
        ]}
      />

      <ChatImageStorageRow disabled={!chatEnabled} />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-emojis" title="Emojis" />

      <SettingsRow label="Favorite Emojis" hint="Custom emojis pinned to the top of your emoji picker.">
        <EmojiListManager
          emojis={customEmojis}
          onChange={setCustomEmojis}
          max={24}
          hint="Pick up to 24 favorite emojis pinned to the top of the emoji picker."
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
            hint="Voice heard by other users when reading your messages aloud."
          >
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
        </>
      )}

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-keybindings" title="Keybindings" />

      <SettingsRow label="Chat Panel Key" hint="Toggle the chat panel visibility." disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={chatPanelKey} onChange={onChangeChatPanelKey} clearLabel="Chat Panel keybind" disabled={!chatEnabled} conflict={conflictFor('chatPanelKey')} />
          <MidiLearnControl
            bindingId="chatPanelKey"
            label="the chat panel"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            disabled={!chatEnabled}
            conflict={midiConflictFor('chatPanelKey')}
          />
        </div>
      </SettingsRow>
      <SettingsRow label="TTS Toggle Key" hint={'Toggle the "Read messages aloud" setting.'} disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsToggleKey} onChange={onChangeTtsToggleKey} clearLabel="TTS Toggle keybind" disabled={!chatEnabled} conflict={conflictFor('ttsToggleKey')} />
          <MidiLearnControl
            bindingId="ttsToggleKey"
            label="TTS"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            disabled={!chatEnabled}
            conflict={midiConflictFor('ttsToggleKey')}
          />
        </div>
      </SettingsRow>
      <SettingsRow label="TTS Stop Key" hint="Immediately stop reading the current message." disabled={!chatEnabled}>
        <div className="kb-position-row">
          <KeybindRow value={ttsStopKey} onChange={onChangeTtsStopKey} clearLabel="TTS Stop keybind" disabled={!chatEnabled} conflict={conflictFor('ttsStopKey')} />
          <MidiLearnControl
            bindingId="ttsStopKey"
            label="stopping TTS"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            disabled={!chatEnabled}
            conflict={midiConflictFor('ttsStopKey')}
          />
        </div>
      </SettingsRow>
    </>
  );
}
