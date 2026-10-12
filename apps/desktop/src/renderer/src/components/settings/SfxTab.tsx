import { useSetting } from '../../hooks/useSetting';
import { DEFAULTS } from '../../lib/settings';
import { Toggle } from './Toggle';
import { SliderRow } from './SliderRow';
import { SfxCueRow } from './SfxCueRow';
import { useCustomSfx } from '../../hooks/useCustomSfx';
import { SettingsCard } from './SettingsCard';
import { ROWS } from './settingsRows';

export function SfxTab(): React.JSX.Element {
  const customSfxError = useCustomSfx().error;
  const [sfxEnabled, onChangeSfxEnabled] = useSetting('sfxEnabled');
  const [sfxVolume, onChangeSfxVolume] = useSetting('sfxVolume');

  return (
    <>
      <SettingsCard
        title="Sound effects"
        wide
        action={<Toggle on={sfxEnabled} onClick={() => onChangeSfxEnabled(!sfxEnabled)} label={ROWS.sfxEnabled.label} />}
      >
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
      </SettingsCard>

      <SettingsCard title="Cues" wide>
        {customSfxError && <p className="field-error">{customSfxError}</p>}

        <div className="sfx-cue-grid">
          <SfxCueRow row={ROWS.sfxJoinLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxSpaceJoinEnabled} />
          <SfxCueRow row={ROWS.sfxSpaceLeaveEnabled} />
          <SfxCueRow row={ROWS.sfxMuteEnabled} />
          <SfxCueRow row={ROWS.sfxMuteOtherEnabled} />
          <SfxCueRow row={ROWS.sfxTransmitEnabled} />
          <SfxCueRow row={ROWS.sfxChatEnabled} />
          <SfxCueRow row={ROWS.sfxDeafenEnabled} />
          <SfxCueRow row={ROWS.sfxModerationEnabled} />
          <SfxCueRow row={ROWS.sfxSpotlightEnabled} />
          <SfxCueRow row={ROWS.sfxScreenShareEnabled} />
          <SfxCueRow row={ROWS.sfxTransferEnabled} />
          <SfxCueRow row={ROWS.sfxSharedFolderEnabled} />
          <SfxCueRow row={ROWS.sfxConnectionEnabled} />
        </div>
      </SettingsCard>
    </>
  );
}
