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
import { ROWS } from './settingsRows';

type ChatTabProps = Pick<
  SettingsModalProps,
  | 'onClearChatHistory'
  | 'midiAvailable' | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
>;

export function ChatTab({
  onClearChatHistory,
  midiAvailable,
  midiLearnTarget,
  onChangeMidiLearnTarget,
}: ChatTabProps): React.JSX.Element {
  const [chatEnabled, onChangeChatEnabled] = useSetting('chatEnabled');
  const [voicePreference, onChangeVoicePreference] = useSetting('voicePreference');
  const [chatFontSize, onChangeChatFontSize] = useSetting('chatFontSize');
  const [chatHistoryPersist, onChangeChatHistoryPersist] = useSetting('chatHistoryPersist');
  const [chatPanelKey, onChangeChatPanelKey] = useSetting('chatPanelKey');
  const [chatShowAvatars, onChangeChatShowAvatars] = useSetting('chatShowAvatars');
  const [chatSpellCheck, onChangeChatSpellCheck] = useSetting('chatSpellCheck');
  const [chatImageDownload, onChangeChatImageDownload] = useSetting('chatImageDownload');
  const [chatTtsEnabled, onChangeChatTtsEnabled] = useSetting('chatTtsEnabled');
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
      <SettingsSection id="section-chat-settings" />

      <ToggleRow
        row={ROWS.chatEnabled}
        value={chatEnabled}
        onChange={onChangeChatEnabled}
      />

      <SliderRow
        row={ROWS.chatFontSize}
        hint={<>{ROWS.chatFontSize.hint} <strong>Currently {chatFontSize}px.</strong></>}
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
        row={ROWS.chatShowAvatars}
        value={chatShowAvatars}
        onChange={onChangeChatShowAvatars}
        disabled={!chatEnabled}
      />

      <ToggleRow
        row={ROWS.chatSpellCheck}
        value={chatSpellCheck}
        onChange={onChangeChatSpellCheck}
        disabled={!chatEnabled}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-images" />

      <SegmentedRow
        row={ROWS.chatImageDownload}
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
      <SettingsSection id="section-chat-emojis" />

      <SettingsRow row={ROWS.customEmojis}>
        <EmojiListManager
          emojis={customEmojis}
          onChange={setCustomEmojis}
          max={24}
          hint="Pick up to 24 favorite emojis pinned to the top of the emoji picker."
        />
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-history" />

      <ToggleRow
        row={ROWS.chatHistoryPersist}
        value={chatHistoryPersist}
        onChange={onChangeChatHistoryPersist}
        disabled={!chatEnabled}
      />

      <ChatHistoryRow disabled={!chatEnabled || !chatHistoryPersist} onCleared={onClearChatHistory} />

      <hr className="settings-divider" />
      <SettingsSection id="section-chat-tts" />

      <ToggleRow
        row={ROWS.chatTtsEnabled}
        value={chatTtsEnabled}
        onChange={onChangeChatTtsEnabled}
        disabled={!chatEnabled}
      />

      {chatEnabled && chatTtsEnabled && (
        <>
          <ToggleRow
            row={ROWS.chatTtsSpeakOwnMessages}
            value={chatTtsSpeakOwnMessages}
            onChange={onChangeChatTtsSpeakOwnMessages}
          />

          <ToggleRow
            row={ROWS.chatTtsSpeakWhenFocused}
            value={chatTtsSpeakWhenFocused}
            onChange={onChangeChatTtsSpeakWhenFocused}
          />

          <ToggleRow
            row={ROWS.chatTtsSpeakName}
            value={chatTtsSpeakName}
            onChange={onChangeChatTtsSpeakName}
          />

          <SettingsRow row={ROWS.voicePreference}>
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
      <SettingsSection id="section-chat-keybindings" />

      <SettingsRow row={ROWS.chatPanelKey} disabled={!chatEnabled}>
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
      <SettingsRow row={ROWS.ttsToggleKey} disabled={!chatEnabled}>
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
      <SettingsRow row={ROWS.ttsStopKey} disabled={!chatEnabled}>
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
