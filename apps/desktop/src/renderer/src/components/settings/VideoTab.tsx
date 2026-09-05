import { useState } from 'react';

import { useCameraPreview } from '../../hooks/useCameraPreview';
import { useSetting } from '../../hooks/useSetting';
import type { VideoQuality } from '@chickadee/shared';
import type { SettingsModalProps } from './types';
import { SettingsSection } from './SettingsSection';
import { CustomSelect } from '../CustomSelect';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SettingsDisclosure } from './SettingsDisclosure';
import { ToggleRow } from './ToggleRow';
import { CUSTOM_PRESET_ID, QUALITY_PRESETS, presetById, presetIdFor } from './qualityPresets';

import {
  computeStageEncoding,
  computeVideoEncoding,
  formatBitrate,
  resolutionLabel,
} from '../../webrtc/encodingParams';

type VideoTabProps = Pick<
  SettingsModalProps,
  | 'hasCamera' | 'videoInputDevices' | 'cameraOn'
> & { openSectionId?: string | null };


export function VideoTab({
  hasCamera = true,
  videoInputDevices,
  cameraOn = false,
  openSectionId,
}: VideoTabProps): React.JSX.Element {
  const [cameraDeviceId, onChangeCameraDeviceId] = useSetting('cameraDeviceId');
  const [cameraFramerate, onChangeCameraFramerate] = useSetting('cameraFramerate');
  const [cameraResolution, onChangeCameraResolution] = useSetting('cameraResolution');
  const [screenFramerate, onChangeScreenFramerate] = useSetting('screenFramerate');
  const [screenResolution, onChangeScreenResolution] = useSetting('screenResolution');
  const [uploadBudgetMbps, onChangeUploadBudgetMbps] = useSetting('uploadBudgetMbps');
  const [videoQuality, onChangeVideoQuality] = useSetting('videoQuality');
  const [screenShareAudio, onChangeScreenShareAudio] = useSetting('screenShareAudio');
  const cameraControlsEnabled = hasCamera;
  // Behind a button, never auto-started: opening Settings must not light the
  // webcam LED. Yields to a live camera rather than opening a second handle.
  const [previewing, setPreviewing] = useState(false);
  const previewActive = previewing && !cameraOn;
  const preview = useCameraPreview({
    active: previewActive,
    deviceId: cameraDeviceId,
    resolution: cameraResolution,
    framerate: cameraFramerate,
  });

  const presetId = presetIdFor(videoQuality, uploadBudgetMbps);
  const budgetBps = uploadBudgetMbps > 0 ? uploadBudgetMbps * 1_000_000 : 0;

  const stageAt = (kind: 'camera' | 'screen', watchers: number) =>
    computeStageEncoding(
      kind,
      kind === 'camera' ? cameraResolution : screenResolution,
      kind === 'camera' ? cameraFramerate : screenFramerate,
      videoQuality,
      watchers,
      budgetBps,
    );

  /**
   * What a stage stream actually sends, at both ends of the watcher split. This
   * lives in the section whose controls produce it rather than in one summary
   * under Quality: the figures depend on THAT section's resolution and framerate,
   * and gathering every combination in one place is what turned the old summary
   * into a paragraph nobody reads.
   */
  const sends = (kind: 'camera' | 'screen'): React.JSX.Element => {
    const setting = kind === 'camera' ? cameraResolution : screenResolution;
    const line = (watchers: number): string => {
      const enc = stageAt(kind, watchers);
      return `${resolutionLabel(setting, enc.scaleResolutionDownBy)} · ${formatBitrate(enc.maxBitrate)}`;
    };
    return (
      <div className="settings-sends">
        <span className="settings-sends__when">1 watcher</span>
        <strong>{line(1)}</strong>
        <span className="settings-sends__when">Full room</span>
        <strong>{line(7)}</strong>
      </div>
    );
  };

  // Judged ALONE: a derate at one watcher means the resolution and the upload
  // bandwidth disagree outright, rather than the room simply having filled up.
  const overQuality = (kind: 'camera' | 'screen'): React.ReactNode =>
    (stageAt(kind, 1).scaleResolutionDownBy ?? 1) > 1 ? (
      <span style={{ color: 'var(--danger-fg)' }}>
        Too high for your upload bandwidth. Lower the resolution or framerate, or raise Upload bandwidth.
      </span>
    ) : undefined;

  const thumbEnc = computeVideoEncoding('camera', cameraResolution, cameraFramerate, videoQuality, 'thumbnail');
  const uncapped = videoQuality === 'max' && uploadBudgetMbps === 0;

  return (
    <>
      <SettingsSection id="section-video-quality" title="Video Upload Bandwidth" />

      <SelectRow
        label="Upload bandwidth"
        hint="Sets your per-stream bitrate and total upload limit, split between viewers. Aim for ~70% of your upload speed to leave room for voice and online games."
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

      <SettingsDisclosure
        label="Custom"
        sectionIds={['section-video-quality']}
        openSectionId={openSectionId}
      >
        <SelectRow
          label="Per-stream bitrate"
          hint="The ceiling for one stage stream, before the upload limit is applied."
          value={videoQuality}
          onChange={(v) => onChangeVideoQuality(v as VideoQuality)}
          options={[
            { value: 'max', label: 'Maximum (uncapped)' },
            { value: 'high', label: 'High (full fidelity)' },
            { value: 'balanced', label: 'Medium (balanced)' },
            { value: 'saver', label: 'Low (data saver)' },
          ]}
        />

        <SelectRow
          label="Total upload limit"
          hint="How much upload the stage stream may use in total, across everyone watching you."
          value={String(uploadBudgetMbps)}
          onChange={(v) => onChangeUploadBudgetMbps(Number(v))}
          options={[
            { value: '0', label: 'No limit — use my full connection' },
            { value: '100', label: '100 Mbps' },
            { value: '50', label: '50 Mbps' },
            { value: '30', label: '30 Mbps' },
            { value: '20', label: '20 Mbps' },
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
        label="Max resolution"
        value={screenResolution}
        onChange={onChangeScreenResolution}
        options={[
          { value: '4K', label: '4K' },
          { value: '1440p', label: '1440p' },
          { value: '1080p', label: '1080p' },
          { value: '720p', label: '720p' },
        ]}
      />

      <SelectRow
        label="Max framerate"
        value={screenFramerate}
        onChange={onChangeScreenFramerate}
        options={[
          { value: '60', label: '60 fps' },
          { value: '30', label: '30 fps (recommended)' },
          { value: '15', label: '15 fps' },
        ]}
      />

      <ToggleRow
        label="Share system / game audio"
        hint="How the share picker starts. Sharing a whole screen shares all system audio, including voice chat — a single window shares only that window's own sound."
        value={screenShareAudio}
        onChange={onChangeScreenShareAudio}
      />

      <SettingsRow label="Sends" hint={overQuality('screen')}>
        {sends('screen')}
      </SettingsRow>

      <hr className="settings-divider" />

      <div id="section-camera" className="settings-subdivision" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
        <span>Camera</span>
        {!hasCamera && (
          <span style={{ color: 'var(--red)', fontSize: 'var(--fs-1)', fontWeight: 'var(--fw-2)', textTransform: 'initial' }}>
            (No camera detected)
          </span>
        )}
      </div>

      <SettingsRow label="Camera" hint="Which camera to send. System Default is whatever Windows picks." disabled={!cameraControlsEnabled}>
        <CustomSelect
          value={cameraDeviceId}
          onChange={onChangeCameraDeviceId}
          options={[
            { value: '', label: 'System Default' },
            ...videoInputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
          ]}
          className="settings-device-select"
        />
      </SettingsRow>

      <SettingsRow
        label="Preview"
        hint={
          cameraOn
            ? 'Your camera is already on — the room is seeing it.'
            : preview.error ?? 'Opens the camera locally, at the settings above, so you can check framing before the room sees it.'
        }
        disabled={!cameraControlsEnabled}
      >
        <div className="camera-preview">
          {preview.stream && (
            <video
              className="camera-preview__video"
              autoPlay
              muted
              playsInline
              ref={(el) => {
                if (el && el.srcObject !== preview.stream) el.srcObject = preview.stream;
              }}
            />
          )}
          <button
            className="seg-btn"
            onClick={() => setPreviewing((p) => !p)}
            disabled={!cameraControlsEnabled || cameraOn}
          >
            {previewActive ? 'Stop' : 'Test camera'}
          </button>
        </div>
      </SettingsRow>

      <SelectRow
        label="Resolution"
        value={cameraResolution}
        onChange={onChangeCameraResolution}
        disabled={!cameraControlsEnabled}
        options={[
          { value: '4K', label: '4K' },
          { value: '1440p', label: '1440p' },
          { value: '1080p', label: '1080p' },
          { value: '720p', label: '720p' },
          { value: '480p', label: '480p' },
        ]}
      />

      <SelectRow
        label="Framerate"
        value={cameraFramerate}
        onChange={onChangeCameraFramerate}
        disabled={!cameraControlsEnabled}
        options={[
          { value: '60', label: '60 fps' },
          { value: '30', label: '30 fps' },
          { value: '15', label: '15 fps' },
        ]}
      />

      <SettingsRow
        label="Sends spotlighted"
        hint={
          overQuality('camera') ?? (
            <>Unspotlighted, in the gallery, it compresses to ~{formatBitrate(thumbEnc.maxBitrate)}.</>
          )
        }
        disabled={!cameraControlsEnabled}
      >
        {sends('camera')}
      </SettingsRow>
    </>
  );
}
