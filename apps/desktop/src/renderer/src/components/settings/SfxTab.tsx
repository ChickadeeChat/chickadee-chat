import { useEffect } from 'react';
import { SETTING_RANGES } from '@chickadee/shared';
import { CircleAlert } from 'lucide-react';
import { useSetting } from '../../hooks/useSetting';
import { ToggleRow } from './ToggleRow';
import { SliderRow } from './SliderRow';
import { SfxCueRow } from './SfxCueRow';
import { SettingsRow } from './SettingsRow';
import { SegmentedGroup } from '../SegmentedGroup';
import { useCustomSfx } from '../../hooks/useCustomSfx';
import { stopCustomSfxPreview } from '../../lib/customSfx';
import { playSfx } from '../../lib/sfx';
import { readSetting } from '../../lib/settings';
import { SettingsCard } from './SettingsCard';
import { ROWS } from './settingsRows';

export function SfxTab(): React.JSX.Element {
  const customSfxError = useCustomSfx().error;
  const [sfxEnabled] = useSetting('sfxEnabled');
  const [sfxSet, setSfxSet] = useSetting('sfxSet');
  useEffect(() => stopCustomSfxPreview, []);

  return (
    <>
      <SettingsCard title="Sound effects" wide>
        <ToggleRow row={ROWS.sfxEnabled} />

        <SliderRow
          row={ROWS.sfxVolume}
          disabled={!sfxEnabled}
          slider={{
            min: SETTING_RANGES.sfxVolume[0],
            max: SETTING_RANGES.sfxVolume[1],
            step: 0.05,
            markers: [0, 0.25, 0.5, 0.75, 1],
            labels: [
              { value: 0, text: '0%' },
              { value: 0.25, text: '25%' },
              { value: 0.5, text: '50%' },
              { value: 0.75, text: '75%' },
              { value: 1, text: '100%' },
            ],
          }}
        />

        <SettingsRow row={ROWS.sfxSet} disabled={!sfxEnabled}>
          <SegmentedGroup
            value={sfxSet}
            onChange={(v) => {
              setSfxSet(v);
              playSfx('join', readSetting('sfxVolume'));
            }}
            options={[
              { value: 'aurora', label: 'Aurora' },
              { value: 'arcade', label: 'Arcade' },
              { value: 'kalimba', label: 'Kalimba' },
            ]}
          />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="Cues" wide>
        {customSfxError && <p className="field-error"><CircleAlert size={12} className="danger-mark" aria-hidden />{customSfxError}</p>}

        <div className="sfx-cue-grid">
          <SfxCueRow row={ROWS.sfxJoinLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxSpaceJoinEnabled} />
          <SfxCueRow row={ROWS.sfxSpaceLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxMuteEnabled} />
          <SfxCueRow row={ROWS.sfxMuteOtherEnabled} />
          <SfxCueRow row={ROWS.sfxTransmitEnabled} />
          <SfxCueRow row={ROWS.sfxChatEnabled} />
          <SfxCueRow row={ROWS.sfxMentionEnabled} />
          <SfxCueRow row={ROWS.sfxDeafenEnabled} />
          <SfxCueRow row={ROWS.sfxModerationEnabled} />
          <SfxCueRow row={ROWS.sfxSpotlightEnabled} />
          <SfxCueRow row={ROWS.sfxWatchEnabled} />
          <SfxCueRow row={ROWS.sfxScreenShareEnabled} />
          <SfxCueRow row={ROWS.sfxCameraEnabled} />
          <SfxCueRow row={ROWS.sfxPeerCameraEnabled} />
          <SfxCueRow row={ROWS.sfxTransferEnabled} />
          <SfxCueRow row={ROWS.sfxSharedFolderEnabled} />
          <SfxCueRow row={ROWS.sfxConnectionEnabled} />
        </div>
      </SettingsCard>
    </>
  );
}
