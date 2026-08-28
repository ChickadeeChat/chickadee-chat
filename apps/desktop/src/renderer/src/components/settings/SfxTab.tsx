import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SettingsSection } from './SettingsSection';
import { SfxCueRow } from './SfxCueRow';
import type { SettingsModalProps } from './types';

type SfxTabProps = Pick<
  SettingsModalProps,
  | 'sfxEnabled' | 'onChangeSfxEnabled'
  | 'sfxJoinLeaveEnabled' | 'onChangeSfxJoinLeaveEnabled'
  | 'sfxLeaveEnabled' | 'onChangeSfxLeaveEnabled'
  | 'sfxMuteEnabled' | 'onChangeSfxMuteEnabled'
  | 'sfxMuteOtherEnabled' | 'onChangeSfxMuteOtherEnabled'
  | 'sfxTransmitEnabled' | 'onChangeSfxTransmitEnabled'
  | 'sfxChatEnabled' | 'onChangeSfxChatEnabled'
  | 'sfxDeafenEnabled' | 'onChangeSfxDeafenEnabled'
  | 'sfxModerationEnabled' | 'onChangeSfxModerationEnabled'
  | 'sfxSpotlightEnabled' | 'onChangeSfxSpotlightEnabled'
  | 'sfxScreenShareEnabled' | 'onChangeSfxScreenShareEnabled'
  | 'sfxTransferEnabled' | 'onChangeSfxTransferEnabled'
  | 'sfxConnectionEnabled' | 'onChangeSfxConnectionEnabled'
  | 'sfxVolume' | 'onChangeSfxVolume'
  | 'customSfxSlots' | 'customSfxBusySlot' | 'customSfxError'
  | 'onChooseCustomSfx' | 'onResetCustomSfx' | 'onPreviewCustomSfx'
>;

export function SfxTab({
  sfxEnabled,
  onChangeSfxEnabled,
  sfxJoinLeaveEnabled,
  onChangeSfxJoinLeaveEnabled,
  sfxLeaveEnabled,
  onChangeSfxLeaveEnabled,
  sfxMuteEnabled,
  onChangeSfxMuteEnabled,
  sfxMuteOtherEnabled,
  onChangeSfxMuteOtherEnabled,
  sfxTransmitEnabled,
  onChangeSfxTransmitEnabled,
  sfxChatEnabled,
  onChangeSfxChatEnabled,
  sfxDeafenEnabled,
  onChangeSfxDeafenEnabled,
  sfxModerationEnabled,
  onChangeSfxModerationEnabled,
  sfxSpotlightEnabled,
  onChangeSfxSpotlightEnabled,
  sfxScreenShareEnabled,
  onChangeSfxScreenShareEnabled,
  sfxTransferEnabled,
  onChangeSfxTransferEnabled,
  sfxConnectionEnabled,
  onChangeSfxConnectionEnabled,
  sfxVolume,
  onChangeSfxVolume,
  customSfxSlots,
  customSfxBusySlot,
  customSfxError,
  onChooseCustomSfx,
  onResetCustomSfx,
  onPreviewCustomSfx,
}: SfxTabProps): React.JSX.Element {
  const [presenceNotifyEnabled, onChangePresenceNotifyEnabled] = useSetting('presenceNotifyEnabled');
  const [presencePulseEnabled, onChangePresencePulseEnabled] = useSetting('presencePulseEnabled');
  const [presenceTtsEnabled, onChangePresenceTtsEnabled] = useSetting('presenceTtsEnabled');
  const hasCustom = (slot: (typeof customSfxSlots)[number]): boolean => customSfxSlots.includes(slot);

  return (
    <>
      <ToggleRow
        label="Sound effects"
        hint="Enable or disable all audio cues."
        value={sfxEnabled}
        onChange={onChangeSfxEnabled}
      />

      <SliderRow
        label="SFX volume"
        hint="Sound effects volume."
        disabled={!sfxEnabled}
        slider={{
          min: 0,
          max: 1,
          step: 0.05,
          value: sfxVolume,
          onChange: onChangeSfxVolume,
          markers: [0, 0.5, 1],
          labels: [
            { value: 0, text: '0%' },
            { value: 0.5, text: '50%' },
            { value: 1, text: '100%' },
          ],
        }}
      />

      {customSfxError && <p className="field-error">{customSfxError}</p>}

      <SfxCueRow
        label="Someone joins"
        hint="Plays when you or anyone else arrives in your room."
        value={sfxJoinLeaveEnabled}
        onChange={onChangeSfxJoinLeaveEnabled}
        disabled={!sfxEnabled}
        slot="join"
        hasCustom={hasCustom('join')}
        busy={customSfxBusySlot === 'join'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Someone leaves"
        hint="Plays when you or anyone else leaves your room."
        value={sfxLeaveEnabled}
        onChange={onChangeSfxLeaveEnabled}
        disabled={!sfxEnabled}
        slot="leave"
        hasCustom={hasCustom('leave')}
        busy={customSfxBusySlot === 'leave'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Mic mute / unmute"
        hint="Plays when toggling mic mute, or pressing Push-to-Talk while muted."
        value={sfxMuteEnabled}
        onChange={onChangeSfxMuteEnabled}
        disabled={!sfxEnabled}
        slot="mute"
        hasCustom={hasCustom('mute')}
        busy={customSfxBusySlot === 'mute'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Mute / unmute others"
        hint="Plays when silencing/unsilencing others."
        value={sfxMuteOtherEnabled}
        onChange={onChangeSfxMuteOtherEnabled}
        disabled={!sfxEnabled}
        slot="muteOther"
        hasCustom={hasCustom('muteOther')}
        busy={customSfxBusySlot === 'muteOther'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Transmission start / stop"
        hint="Plays when mic opens or closes."
        value={sfxTransmitEnabled}
        onChange={onChangeSfxTransmitEnabled}
        disabled={!sfxEnabled}
        slot="transmit"
        hasCustom={hasCustom('transmit')}
        busy={customSfxBusySlot === 'transmit'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Chat messages"
        hint="Plays on incoming chat messages."
        value={sfxChatEnabled}
        onChange={onChangeSfxChatEnabled}
        disabled={!sfxEnabled}
        slot="chat"
        hasCustom={hasCustom('chat')}
        busy={customSfxBusySlot === 'chat'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Deafen / undeafen"
        hint="Plays when toggling deafen."
        value={sfxDeafenEnabled}
        onChange={onChangeSfxDeafenEnabled}
        disabled={!sfxEnabled}
        slot="deafen"
        hasCustom={hasCustom('deafen')}
        busy={customSfxBusySlot === 'deafen'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Moderation & Space events"
        hint="Plays when kicked/banned, a room or Space locks or unlocks, or ownership is transferred to you."
        value={sfxModerationEnabled}
        onChange={onChangeSfxModerationEnabled}
        disabled={!sfxEnabled}
        slot="moderation"
        hasCustom={hasCustom('moderation')}
        busy={customSfxBusySlot === 'moderation'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Stage spotlight"
        hint="Plays when someone claims or loses the camera stage spotlight."
        value={sfxSpotlightEnabled}
        onChange={onChangeSfxSpotlightEnabled}
        disabled={!sfxEnabled}
        slot="spotlight"
        hasCustom={hasCustom('spotlight')}
        busy={customSfxBusySlot === 'spotlight'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Screen sharing"
        hint="Plays when a screen share starts or stops."
        value={sfxScreenShareEnabled}
        onChange={onChangeSfxScreenShareEnabled}
        disabled={!sfxEnabled}
        slot="screenShare"
        hasCustom={hasCustom('screenShare')}
        busy={customSfxBusySlot === 'screenShare'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="File transfers"
        hint="Plays when a file transfer finishes or fails."
        value={sfxTransferEnabled}
        onChange={onChangeSfxTransferEnabled}
        disabled={!sfxEnabled}
        slot="transfer"
        hasCustom={hasCustom('transfer')}
        busy={customSfxBusySlot === 'transfer'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        label="Connection health"
        hint="Plays when a peer's connection degrades, fails, or recovers."
        value={sfxConnectionEnabled}
        onChange={onChangeSfxConnectionEnabled}
        disabled={!sfxEnabled}
        slot="connection"
        hasCustom={hasCustom('connection')}
        busy={customSfxBusySlot === 'connection'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />

      {/* The non-cue half of the same feature. It lives here rather than being
          split across the Chat/UI/App tabs because "did I notice someone arrive"
          is one decision, and these are the knobs for it. */}
      <SettingsSection id="section-presence" title="Join & leave announcements" />

      <ToggleRow
        label="Highlight arrivals"
        hint="Briefly highlights the new arrival's row and tile."
        value={presencePulseEnabled}
        onChange={onChangePresencePulseEnabled}
      />
      <ToggleRow
        label="Read arrivals aloud"
        hint="Speaks “Alice joined the room” in their own voice, just after the sound."
        value={presenceTtsEnabled}
        onChange={onChangePresenceTtsEnabled}
      />
      <ToggleRow
        label="Notify when unfocused"
        hint="Desktop notification when someone joins while you're in another app or a game."
        value={presenceNotifyEnabled}
        onChange={onChangePresenceNotifyEnabled}
      />
    </>
  );
}
