import { ArrowBigUpDash, ArrowLeftRight, CameraOff } from 'lucide-react';
import type { VideoQuality } from '@chickadee/shared';
import { CustomSelect } from './CustomSelect';
import { BarMenu } from './BarMenu';
import { useSetting } from '../hooks/useSetting';
import { useHasCamera } from '../hooks/useMediaDevices';
import { usePresence } from '../hooks/usePresence';
import { useLocalCapture } from '../lib/localCapture';
import { openModal } from '../lib/modals';
import { ownStageKind } from '../lib/stage';
import { spotlightCamera } from '../lib/stageSlot';
import { showToast } from '../lib/toasts';
import { computeStageEncoding, resolutionLabel } from '../webrtc/encodingParams';
import {
  CUSTOM_PRESET_ID,
  QUALITY_PRESETS,
  applyPreset,
  framerateOptions,
  presetIdFor,
  resolutionOptions,
} from './settings/videoOptions';

interface VideoMenuProps {
  onClose: () => void;
  anchorRect: DOMRect;
  /** The way on beside our own tile's button, which "Show my own tile" can hide. */
}

export function VideoMenu({
  onClose,
  anchorRect,
}: VideoMenuProps): React.JSX.Element {
  const hasCamera = useHasCamera();
  const cameraOn = useLocalCapture((s) => s.camera != null);
  const sharing = useLocalCapture((s) => s.screen != null);
  const offStage = usePresence((s) => ownStageKind(s.spotlightHolderId, s.spotlightKind, s.selfId) == null);
  const [activeVideoMode, setActiveVideoMode] = useSetting('defaultVideoAction');
  const onSelectVideoMode = (mode: 'camera' | 'screen'): void => {
    if (mode === 'camera' && !hasCamera) {
      // The mode stays as it was.
      showToast('No camera detected.', { icon: CameraOff });
      onClose();
    } else setActiveVideoMode(mode);
  };
  const [cameraResolution, onChangeCameraResolution] = useSetting('cameraResolution');
  const [cameraFramerate, onChangeCameraFramerate] = useSetting('cameraFramerate');
  const [screenResolution, onChangeScreenResolution] = useSetting('screenResolution');
  const [screenFramerate, onChangeScreenFramerate] = useSetting('screenFramerate');
  const [videoQuality] = useSetting('videoQuality');
  const [uploadBudgetMbps] = useSetting('uploadBudgetMbps');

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
    <BarMenu
      anchorRect={anchorRect}
      onClose={onClose}
      settingsTab="video"
      head={
        <div style={{ display: 'flex', flex: 1, gap: 'var(--s-1)' }}>
          <button
            type="button"
            className={`seg-btn${activeVideoMode === 'screen' ? ' seg-btn--active' : ''}`}
            style={{ flex: 1, borderRadius: 'var(--r-1)', textAlign: 'center' }}
            onClick={() => onSelectVideoMode('screen')}
          >
            Screen
            {sharing && activeVideoMode !== 'screen' && <span className="live-dot" />}
          </button>
          <button
            type="button"
            className={`seg-btn${activeVideoMode === 'camera' ? ' seg-btn--active' : ''}`}
            style={{ flex: 1, borderRadius: 'var(--r-1)', textAlign: 'center' }}
            onClick={() => onSelectVideoMode('camera')}
          >
            Camera
            {cameraOn && activeVideoMode !== 'camera' && <span className="live-dot" />}
          </button>
        </div>
      }
    >
        <div className="label" style={{ marginBottom: 'var(--s-1)' }}>{camera ? 'Resolution' : 'Max resolution'}</div>
        <CustomSelect
          value={resolution}
          onChange={camera ? onChangeCameraResolution : onChangeScreenResolution}
          options={resolutionOptions(camera ? 'camera' : 'screen')}
          className="settings-device-select"
        />

        <div className="label" style={{ marginTop: 'var(--s-2)', marginBottom: 'var(--s-1)' }}>{camera ? 'Framerate' : 'Max framerate'}</div>
        <CustomSelect
          value={framerate}
          onChange={camera ? onChangeCameraFramerate : onChangeScreenFramerate}
          options={framerateOptions(camera ? 'camera' : 'screen')}
          className="settings-device-select"
        />

        <div className="label" style={{ marginTop: 'var(--s-2)', marginBottom: 'var(--s-1)' }}>Upload bandwidth</div>
        <CustomSelect
          value={presetId}
          onChange={applyPreset}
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

        {!camera && sharing && (
          <button
            type="button"
            className="btn btn--secondary btn--block"
            style={{ marginTop: 'var(--s-2)', color: 'var(--accent-ink)' }}
            onClick={() => {
              onClose();
              openModal({ kind: 'screenPicker' });
            }}
          >
            <ArrowLeftRight size={16} />
            <span>Switch source</span>
          </button>
        )}

        {camera && cameraOn && offStage && (
          <button
            type="button"
            className="btn btn--secondary btn--block"
            style={{ marginTop: 'var(--s-2)' }}
            onClick={() => {
              onClose();
              spotlightCamera();
            }}
          >
            <ArrowBigUpDash size={16} />
            <span>Spotlight your camera</span>
          </button>
        )}
    </BarMenu>
  );
}
