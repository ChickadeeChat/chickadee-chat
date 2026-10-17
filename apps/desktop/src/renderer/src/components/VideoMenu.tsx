import { Settings } from 'lucide-react';
import type { VideoQuality } from '@chickadee/shared';
import { CustomSelect } from './CustomSelect';
import { ChevronMenu } from './ChevronMenu';
import { useSetting } from '../hooks/useSetting';
import { useHasCamera } from '../hooks/useMediaDevices';
import { computeStageEncoding, resolutionLabel } from '../webrtc/encodingParams';
import { CUSTOM_PRESET_ID, QUALITY_PRESETS, presetById, presetIdFor } from './settings/qualityPresets';

interface VideoMenuProps {
  onOpenVideoSettings: () => void;
  onClose: () => void;
  anchorRect: DOMRect;
  /** Camera picked with no camera to pick: the mode stays as it was. */
  onNoCamera: () => void;
}

const CAMERA_RESOLUTIONS = [
  { value: '4K', label: '4K' },
  { value: '1440p', label: '1440p' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
];

const SCREEN_RESOLUTIONS = CAMERA_RESOLUTIONS.filter((o) => o.value !== '480p');

const FRAMERATES = [
  { value: '60', label: '60 fps' },
  { value: '30', label: '30 fps' },
  { value: '15', label: '15 fps' },
];

export function VideoMenu({
  onOpenVideoSettings,
  onClose,
  anchorRect,
  onNoCamera,
}: VideoMenuProps): React.JSX.Element {
  const hasCamera = useHasCamera();
  const [activeVideoMode, setActiveVideoMode] = useSetting('defaultVideoAction');
  const onSelectVideoMode = (mode: 'camera' | 'screen'): void => {
    if (mode === 'camera' && !hasCamera) onNoCamera();
    else setActiveVideoMode(mode);
  };
  const [cameraResolution, onChangeCameraResolution] = useSetting('cameraResolution');
  const [cameraFramerate, onChangeCameraFramerate] = useSetting('cameraFramerate');
  const [screenResolution, onChangeScreenResolution] = useSetting('screenResolution');
  const [screenFramerate, onChangeScreenFramerate] = useSetting('screenFramerate');
  const [videoQuality, onChangeVideoQuality] = useSetting('videoQuality');
  const [uploadBudgetMbps, onChangeUploadBudgetMbps] = useSetting('uploadBudgetMbps');

  const camera = activeVideoMode === 'camera' && hasCamera;
  const resolution = camera ? cameraResolution : screenResolution;
  const framerate = camera ? cameraFramerate : screenFramerate;
  const presetId = presetIdFor(videoQuality, uploadBudgetMbps);

  // What a given Quality would actually send at the current resolution/framerate,
  // judged at ONE watcher (the same rule as the Settings notice). Carrying it in
  // each option's label puts the trade in front of the choice being made, and
  // CustomSelect renders the selected label on the closed trigger, so it states
  // permanently what a separate warning line only said once something was wrong.
  const sentAt = (quality: VideoQuality, budgetMbps: number): string =>
    resolutionLabel(
      resolution,
      computeStageEncoding(
        camera ? 'camera' : 'screen',
        resolution,
        framerate,
        quality,
        1,
        budgetMbps,
      ).scaleResolutionDownBy,
    );

  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} width={236} className="audio-menu menu-surface" snapToControlBar={true}>
        <div className="audio-menu__head">
          <div style={{ display: 'flex', flex: 1, gap: 'var(--s-1)' }}>
            <button
              type="button"
              className={`seg-btn${activeVideoMode === 'screen' ? ' seg-btn--active' : ''}`}
              style={{ flex: 1, borderRadius: 'var(--r-1)', textAlign: 'center' }}
              onClick={() => onSelectVideoMode('screen')}
            >
              Screen
            </button>
            <button
              type="button"
              className={`seg-btn${activeVideoMode === 'camera' ? ' seg-btn--active' : ''}`}
              style={{ flex: 1, borderRadius: 'var(--r-1)', textAlign: 'center' }}
              onClick={() => onSelectVideoMode('camera')}
            >
              Camera
            </button>
          </div>
          <button type="button" className="icon-btn" onClick={onOpenVideoSettings} title="Video settings" aria-label="Video settings">
            <Settings size={14} />
          </button>
        </div>

        <div className="label" style={{ marginBottom: 'var(--s-1)' }}>{camera ? 'Resolution' : 'Max resolution'}</div>
        <CustomSelect
          value={resolution}
          onChange={camera ? onChangeCameraResolution : onChangeScreenResolution}
          options={camera ? CAMERA_RESOLUTIONS : SCREEN_RESOLUTIONS}
          className="settings-device-select"
        />

        <div className="label" style={{ marginTop: 'var(--s-2)', marginBottom: 'var(--s-1)' }}>{camera ? 'Framerate' : 'Max framerate'}</div>
        <CustomSelect
          value={framerate}
          onChange={camera ? onChangeCameraFramerate : onChangeScreenFramerate}
          options={FRAMERATES}
          className="settings-device-select"
        />

        <div className="label" style={{ marginTop: 'var(--s-2)', marginBottom: 'var(--s-1)' }}>Upload bandwidth</div>
        <CustomSelect
          value={presetId}
          onChange={(id) => {
            const preset = presetById(id);
            if (!preset) return; // 'Custom' is a state, not a choice
            onChangeVideoQuality(preset.videoQuality);
            onChangeUploadBudgetMbps(preset.uploadBudgetMbps);
          }}
          options={[
            ...QUALITY_PRESETS.map((p) => ({
              value: p.id,
              label: `${p.short} (${p.uploadBudgetMbps} Mbps) · ${sentAt(p.videoQuality, p.uploadBudgetMbps)}`,
            })),
            ...(presetId === CUSTOM_PRESET_ID
              ? [
                  {
                    value: CUSTOM_PRESET_ID,
                    label: `Custom${uploadBudgetMbps > 0 ? ` (${uploadBudgetMbps} Mbps)` : ''} · ${sentAt(videoQuality, uploadBudgetMbps)}`,
                  },
                ]
              : []),
          ]}
          className="settings-device-select"
        />
    </ChevronMenu>
  );
}
