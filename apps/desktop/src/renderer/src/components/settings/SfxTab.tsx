import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SfxCueRow } from './SfxCueRow';
import type { SettingsModalProps } from './types';
import { ROWS } from './settingsRows';

type SfxTabProps = Pick<
  SettingsModalProps,
  | 'customSfxSlots' | 'customSfxBusySlot' | 'customSfxError'
  | 'onChooseCustomSfx' | 'onResetCustomSfx' | 'onPreviewCustomSfx'
>;

export function SfxTab({
  customSfxSlots,
  customSfxBusySlot,
  customSfxError,
  onChooseCustomSfx,
  onResetCustomSfx,
  onPreviewCustomSfx,
}: SfxTabProps): React.JSX.Element {
  const [sfxEnabled, onChangeSfxEnabled] = useSetting('sfxEnabled');
  const [sfxVolume, onChangeSfxVolume] = useSetting('sfxVolume');
  const [sfxJoinLeaveEnabled, onChangeSfxJoinLeaveEnabled] = useSetting('sfxJoinLeaveEnabled');
  const [sfxLeaveEnabled, onChangeSfxLeaveEnabled] = useSetting('sfxLeaveEnabled');
  const [sfxSpaceJoinEnabled, onChangeSfxSpaceJoinEnabled] = useSetting('sfxSpaceJoinEnabled');
  const [sfxSpaceLeaveEnabled, onChangeSfxSpaceLeaveEnabled] = useSetting('sfxSpaceLeaveEnabled');
  const [sfxMuteEnabled, onChangeSfxMuteEnabled] = useSetting('sfxMuteEnabled');
  const [sfxMuteOtherEnabled, onChangeSfxMuteOtherEnabled] = useSetting('sfxMuteOtherEnabled');
  const [sfxTransmitEnabled, onChangeSfxTransmitEnabled] = useSetting('sfxTransmitEnabled');
  const [sfxChatEnabled, onChangeSfxChatEnabled] = useSetting('sfxChatEnabled');
  const [sfxDeafenEnabled, onChangeSfxDeafenEnabled] = useSetting('sfxDeafenEnabled');
  const [sfxModerationEnabled, onChangeSfxModerationEnabled] = useSetting('sfxModerationEnabled');
  const [sfxSpotlightEnabled, onChangeSfxSpotlightEnabled] = useSetting('sfxSpotlightEnabled');
  const [sfxScreenShareEnabled, onChangeSfxScreenShareEnabled] = useSetting('sfxScreenShareEnabled');
  const [sfxTransferEnabled, onChangeSfxTransferEnabled] = useSetting('sfxTransferEnabled');
  const [sfxSharedFolderEnabled, onChangeSfxSharedFolderEnabled] = useSetting('sfxSharedFolderEnabled');
  const [sfxConnectionEnabled, onChangeSfxConnectionEnabled] = useSetting('sfxConnectionEnabled');
  const hasCustom = (slot: (typeof customSfxSlots)[number]): boolean => customSfxSlots.includes(slot);

  return (
    <>
      <ToggleRow
        row={ROWS.sfxEnabled}
        value={sfxEnabled}
        onChange={onChangeSfxEnabled}
      />

      <SliderRow
        row={ROWS.sfxVolume}
        disabled={!sfxEnabled}
        slider={{
          min: 0,
          max: 1,
          step: 0.05,
          value: sfxVolume,
          onChange: onChangeSfxVolume,
          markers: [0, 0.25, 0.5, 0.75, 1],
          labels: [
            { value: 0, text: '0%' },
            { value: 0.25, text: '25%' },
            { value: 0.5, text: '50%' },
            { value: 0.75, text: '75%' },
            { value: 1, text: '100%' },
          ],
          defaultValue: DEFAULTS.sfxVolume,
        }}
      />

      {customSfxError && <p className="field-error">{customSfxError}</p>}

      <SfxCueRow
        row={ROWS.sfxJoinLeaveEnabled}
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
        row={ROWS.sfxLeaveEnabled}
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
        row={ROWS.sfxSpaceJoinEnabled}
        value={sfxSpaceJoinEnabled}
        onChange={onChangeSfxSpaceJoinEnabled}
        disabled={!sfxEnabled}
        slot="spaceJoin"
        hasCustom={hasCustom('spaceJoin')}
        busy={customSfxBusySlot === 'spaceJoin'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        row={ROWS.sfxSpaceLeaveEnabled}
        value={sfxSpaceLeaveEnabled}
        onChange={onChangeSfxSpaceLeaveEnabled}
        disabled={!sfxEnabled}
        slot="spaceLeave"
        hasCustom={hasCustom('spaceLeave')}
        busy={customSfxBusySlot === 'spaceLeave'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        row={ROWS.sfxMuteEnabled}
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
        row={ROWS.sfxMuteOtherEnabled}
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
        row={ROWS.sfxTransmitEnabled}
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
        row={ROWS.sfxChatEnabled}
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
        row={ROWS.sfxDeafenEnabled}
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
        row={ROWS.sfxModerationEnabled}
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
        row={ROWS.sfxSpotlightEnabled}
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
        row={ROWS.sfxScreenShareEnabled}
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
        row={ROWS.sfxTransferEnabled}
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
        row={ROWS.sfxSharedFolderEnabled}
        value={sfxSharedFolderEnabled}
        onChange={onChangeSfxSharedFolderEnabled}
        disabled={!sfxEnabled}
        slot="sharedFolder"
        hasCustom={hasCustom('sharedFolder')}
        busy={customSfxBusySlot === 'sharedFolder'}
        onChoose={onChooseCustomSfx}
        onReset={onResetCustomSfx}
        onPreview={onPreviewCustomSfx}
      />
      <SfxCueRow
        row={ROWS.sfxConnectionEnabled}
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

    </>
  );
}
