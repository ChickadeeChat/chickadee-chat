import { useSetting } from '../../hooks/useSetting';
import type { VideoQuality } from '@chickadee/shared';
import type { SettingsModalProps } from './types';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SettingsDisclosure } from './SettingsDisclosure';
import { CUSTOM_PRESET_ID, QUALITY_PRESETS, presetById, presetIdFor } from './qualityPresets';

import {
  applyUploadBudget,
  computeAudioEncoding,
  computeVideoEncoding,
  formatBitrate,
} from '../../webrtc/encodingParams';

type VideoTabProps = Pick<
  SettingsModalProps,
  | 'hasCamera'
> & { openSectionId?: string | null };


export function VideoTab({
  hasCamera = true,
  openSectionId,
}: VideoTabProps): React.JSX.Element {
  const [cameraFramerate, onChangeCameraFramerate] = useSetting('cameraFramerate');
  const [cameraResolution, onChangeCameraResolution] = useSetting('cameraResolution');
  const [screenFramerate, onChangeScreenFramerate] = useSetting('screenFramerate');
  const [screenResolution, onChangeScreenResolution] = useSetting('screenResolution');
  const [uploadBudgetMbps, onChangeUploadBudgetMbps] = useSetting('uploadBudgetMbps');
  const [videoQuality, onChangeVideoQuality] = useSetting('videoQuality');
  const [audioQuality] = useSetting('audioQuality');
  const cameraControlsEnabled = hasCamera;

  const presetId = presetIdFor(videoQuality, uploadBudgetMbps);
  const budgetBps = uploadBudgetMbps > 0 ? uploadBudgetMbps * 1_000_000 : 0;

  // The stage cap is min(tier, budget / watchers), so it is a RANGE, not a number.
  // Quoting only the tier is what let "Maximum (uncapped)" sit three lines above
  // "total stays under 12 Mbps".
  const stageAt = (kind: 'camera' | 'screen', watchers: number) => {
    const resolution = kind === 'camera' ? cameraResolution : screenResolution;
    const framerate = kind === 'camera' ? cameraFramerate : screenFramerate;
    const base = computeVideoEncoding(kind, resolution, framerate, videoQuality, 'stage');
    return applyUploadBudget(base, watchers, budgetBps);
  };
  const thumbEnc = computeVideoEncoding('camera', cameraResolution, cameraFramerate, videoQuality, 'thumbnail');
  const range = (kind: 'camera' | 'screen'): string => {
    const alone = formatBitrate(stageAt(kind, 1).maxBitrate);
    const full = formatBitrate(stageAt(kind, 7).maxBitrate);
    return alone === full ? alone : `${full} – ${alone}`;
  };
  // The budget bounds the STAGE only, so quoting it as a total is what made the
  // old "Total outbound bandwidth" hint wrong. Seven peers each get a thumbnail
  // and a copy of our mic, and none of that is in the budget.
  const otherUploadBps =
    7 * ((thumbEnc.maxBitrate ?? 0) + computeAudioEncoding(audioQuality).maxAverageBitrate);
  const uncapped = videoQuality === 'max' && uploadBudgetMbps === 0;

  return (
    <>
      <SettingsSection id="section-video-quality" title="Video Quality" />

      <SelectRow
        label="Quality"
        hint="Sets both the per-stream ceiling and how much upload the app may use for it. The Mbps figure is the total across everyone watching you."
        value={presetId}
        onChange={(id) => {
          const preset = presetById(id);
          if (!preset) return; // 'Custom' is a state, not a choice — the pair already says so
          onChangeVideoQuality(preset.videoQuality);
          onChangeUploadBudgetMbps(preset.uploadBudgetMbps);
        }}
        options={[
          ...QUALITY_PRESETS.map((p) => ({ value: p.id, label: p.label })),
          ...(presetId === CUSTOM_PRESET_ID
            ? [{ value: CUSTOM_PRESET_ID, label: 'Custom' }]
            : []),
        ]}
      />

      <SettingsRow
        label="What this sends"
        hint={
          <>
            On the <strong>stage</strong> (spotlighted): screen <strong>{range('screen')}</strong> · {screenResolution} · {stageAt('screen', 1).maxFramerate} fps
            {hasCamera && (
              <> · camera <strong>{range('camera')}</strong> · {cameraResolution} · {stageAt('camera', 1).maxFramerate} fps</>
            )}
            <br />
            The range is per watcher: the budget is split as more people watch, so the lower figure is a full room.<br />
            In the <strong>gallery</strong>: other webcams compress to <strong>~{formatBitrate(thumbEnc.maxBitrate)}</strong> each.<br />
            Voice and gallery thumbnails sit <em>outside</em> this budget — about <strong>{formatBitrate(otherUploadBps)}</strong> more in a full room.
          </>
        }
      />

      <SettingsDisclosure
        label="Custom"
        sectionIds={['section-video-quality']}
        openSectionId={openSectionId}
      >
        <SelectRow
          label="Per-stream quality"
          hint="The ceiling for one stage stream, before the upload limit is applied."
          value={videoQuality}
          onChange={(v) => onChangeVideoQuality(v as VideoQuality)}
          options={[
            { value: 'max', label: 'Maximum (no per-stream cap)' },
            { value: 'high', label: 'High' },
            { value: 'balanced', label: 'Medium' },
            { value: 'saver', label: 'Low' },
          ]}
        />

        <SelectRow
          label="Upload limit"
          hint="How much upload the stage stream may use in total, across everyone watching you."
          value={String(uploadBudgetMbps)}
          onChange={(v) => onChangeUploadBudgetMbps(Number(v))}
          options={[
            { value: '0', label: 'No limit — use my full connection' },
            { value: '50', label: '50 Mbps' },
            { value: '30', label: '30 Mbps' },
            { value: '20', label: '20 Mbps' },
            { value: '12', label: '12 Mbps' },
            { value: '10', label: '10 Mbps' },
            { value: '5', label: '5 Mbps' },
          ]}
        />

        {uncapped && (
          <SettingsRow
            label={<span style={{ color: 'var(--danger-fg)' }}>No ceiling at all</span>}
            hint={
              <span style={{ color: 'var(--danger-fg)' }}>
                Maximum removes the per-stream cap and No limit removes the total, so nothing bounds your
                upload. On a 4K share to a full room this can saturate a home connection.
              </span>
            }
          />
        )}
      </SettingsDisclosure>

      <hr className="settings-divider" />
      <SettingsSection id="section-screen-share" title="Screen Share" />

      <SelectRow
        label="Screen resolution limit"
        hint="Maximum resolution for screen sharing."
        value={screenResolution}
        onChange={onChangeScreenResolution}
        options={[
          { value: '720p', label: '720p' },
          { value: '1080p', label: '1080p' },
          { value: '1440p', label: '1440p' },
          { value: '4K', label: '4K' },
        ]}
      />

      <SelectRow
        label="Screen framerate limit"
        hint="Maximum framerate for screen sharing."
        value={screenFramerate}
        onChange={onChangeScreenFramerate}
        options={[
          { value: '15', label: '15 fps' },
          { value: '30', label: '30 fps (recommended)' },
          { value: '60', label: '60 fps' },
        ]}
      />

      <hr className="settings-divider" />

      <div id="section-camera" className="settings-subdivision" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
        <span>Camera</span>
        {!hasCamera && (
          <span style={{ color: 'var(--red)', fontSize: 'var(--fs-1)', fontWeight: 'var(--fw-2)', textTransform: 'initial' }}>
            (No camera detected)
          </span>
        )}
      </div>

      <SelectRow
        label="Streaming resolution"
        hint="Higher resolutions require more bandwidth."
        value={cameraResolution}
        onChange={onChangeCameraResolution}
        disabled={!cameraControlsEnabled}
        options={[
          { value: '480p', label: '480p' },
          { value: '720p', label: '720p' },
          { value: '1080p', label: '1080p' },
          { value: '1440p', label: '1440p' },
          { value: '4K', label: '4K' },
        ]}
      />

      <SelectRow
        label="Framerate"
        hint="Camera stream framerate."
        value={cameraFramerate}
        onChange={onChangeCameraFramerate}
        disabled={!cameraControlsEnabled}
        options={[
          { value: '15', label: '15 fps' },
          { value: '30', label: '30 fps' },
          { value: '60', label: '60 fps' },
        ]}
      />
    </>
  );
}

