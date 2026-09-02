import { useSetting } from '../../hooks/useSetting';
import type { AudioQuality } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { KeybindRow } from '../KeybindRow';
import { thresholdToPct, pctToThreshold } from '../../lib/audioGate';
import { computeAudioEncoding, computeScreenAudioEncoding, formatBitrate } from '../../webrtc/encodingParams';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import type { SettingsModalProps } from './types';

type AudioTabProps = Pick<
  SettingsModalProps,
  | 'inputDevices' | 'outputDevices'
  | 'inputDeviceId' | 'onChangeInputDevice'
  | 'outputDeviceId' | 'onChangeOutputDevice'
  | 'noiseSuppression' | 'onChangeNoiseSuppression'
  | 'echoCancellation' | 'onChangeEchoCancellation'
  | 'autoGainControl' | 'onChangeAutoGainControl'
  | 'analyserNode'
> & {
  micBars: React.MutableRefObject<Set<HTMLDivElement>
>;
};

export function AudioTab({
  inputDevices,
  outputDevices,
  inputDeviceId,
  onChangeInputDevice,
  outputDeviceId,
  onChangeOutputDevice,
  noiseSuppression,
  onChangeNoiseSuppression,
  echoCancellation,
  onChangeEchoCancellation,
  autoGainControl,
  onChangeAutoGainControl,
  analyserNode,
  micBars,
}: AudioTabProps): React.JSX.Element {
  const [audioQuality, onChangeAudioQuality] = useSetting('audioQuality');
  const [inputMode, onChangeInputMode] = useSetting('inputMode');
  const [micVolume, onChangeMicVolume] = useSetting('micVolume');
  const [normalizeVoices, onChangeNormalizeVoices] = useSetting('normalizeVoices');
  const [outputVolume, onChangeOutputVolume] = useSetting('outputVolume');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [pushToTalkKey, onChangePushToTalkKey] = useSetting('pushToTalkKey');
  const [vadReleaseMs, onChangeVadReleaseMs] = useSetting('vadReleaseMs');
  const [vadThreshold, onChangeVadThreshold] = useSetting('vadThreshold');
  return (
    <>
      <SettingsSection id="section-devices" title="Devices" />

      <SettingsRow label="Input device (microphone)" hint="Select your active microphone.">
        <CustomSelect
          value={inputDeviceId}
          onChange={onChangeInputDevice}
          options={[
            { value: '', label: 'System Default' },
            ...inputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
          ]}
          className="settings-device-select"
        />
      </SettingsRow>

      <SliderRow
        label="Mic volume"
        hint="Adjust mic level. >100% boosts gain and threshold sensitivity."
        slider={{
          min: 0,
          max: 2,
          step: 0.05,
          value: micVolume,
          onChange: onChangeMicVolume,
          boostFrom: 1.0,
          markers: [0, 0.5, 1.0, 1.5, 2.0],
          labels: [
            { value: 0, text: '0%' },
            { value: 1.0, text: '100% (Normal)' },
            { value: 2.0, text: '200%' },
          ],
          snapThreshold: 0.08,
        }}
        meter={{ bars: micBars, online: !!analyserNode }}
      />

      <SettingsRow label="Output device (speakers)" hint="Select your speakers or headphones.">
        <CustomSelect
          value={outputDeviceId}
          onChange={onChangeOutputDevice}
          options={[
            { value: '', label: 'System Default' },
            ...outputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
          ]}
          className="settings-device-select"
        />
      </SettingsRow>

      <SliderRow
        label="Output volume"
        hint="Master volume for incoming audio. >100% may distort."
        slider={{
          min: 0,
          max: 2,
          step: 0.05,
          value: outputVolume,
          onChange: onChangeOutputVolume,
          boostFrom: 1.0,
          markers: [0, 0.5, 1.0, 1.5, 2.0],
          labels: [
            { value: 0, text: '0%' },
            { value: 1.0, text: '100%' },
            { value: 2.0, text: '200%' },
          ],
          snapThreshold: 0.04,
        }}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-input-mode" title="Input Mode" />

      <SegmentedRow
        label="How your mic transmits"
        hint="Voice: opens when speaking. Push-to-Talk: key press required."
        value={inputMode}
        onChange={onChangeInputMode}
        options={[
          { value: 'voice', label: 'Voice' },
          { value: 'ptt', label: 'Push-to-Talk' },
        ]}
      />

      {inputMode === 'voice' && (
        <>
          <SliderRow
            label="Voice threshold"
            hint="Minimum volume required to transmit. Higher requires louder speech."
            slider={{
              min: 0,
              max: 100,
              step: 1,
              value: thresholdToPct(vadThreshold),
              onChange: (pct) => onChangeVadThreshold(pctToThreshold(pct)),
              markers: [0, 50, 100],
              labels: [
                { value: 0, text: 'Low' },
                { value: 50, text: 'Medium' },
                { value: 100, text: 'High' },
              ],
              snapThreshold: 1.5,
            }}
            meter={{ bars: micBars, online: !!analyserNode, threshold: vadThreshold }}
          />

          <SliderRow
            label="Voice hold time"
            hint={<>Duration mic stays open after speaking ends. <strong>Currently {vadReleaseMs} ms.</strong></>}
            slider={{
              value: vadReleaseMs,
              onChange: onChangeVadReleaseMs,
              snapValues: [100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000],
              labels: [
                { value: 100, text: 'Short' },
                { value: 1000, text: 'Medium' },
                { value: 3000, text: 'Long' },
              ],
            }}
          />
        </>
      )}

      {inputMode === 'ptt' && (
        <>
          <SegmentedRow
            label="Push-to-talk mode"
            hint="Hold: live while pressed. Toggle: press to mute/unmute."
            value={pttMode}
            onChange={onChangePttMode}
            options={[
              { value: 'hold', label: 'Hold' },
              { value: 'toggle', label: 'Toggle' },
            ]}
          />

          <SettingsRow label="Push-to-talk key" hint="System-wide hotkey. Pick an unused key.">
            <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" />
          </SettingsRow>
        </>
      )}

      <hr className="settings-divider" />
      <SettingsSection id="section-processing" title="Processing" />

      <ToggleRow
        label="Noise suppression"
        hint="Removes steady background noise while speaking."
        value={noiseSuppression}
        onChange={onChangeNoiseSuppression}
      />
      <ToggleRow
        label="Echo cancellation"
        hint="Prevents mic from picking up speaker audio. Disable if using headphones."
        value={echoCancellation}
        onChange={onChangeEchoCancellation}
      />
      <ToggleRow
        label="Automatic gain control"
        hint="Automatically adjusts mic volume to a consistent level."
        value={autoGainControl}
        onChange={onChangeAutoGainControl}
      />
      <ToggleRow
        label="Normalize voices"
        hint="Auto-levels incoming audio. Boosts quiet users, tames loud ones."
        value={normalizeVoices}
        onChange={onChangeNormalizeVoices}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-voice-quality" title="Voice Quality" />

      <SelectRow
        label="Quality"
        hint="Caps the bitrate of your voice, in both directions: what you send, and what you ask each person to send you."
        value={audioQuality}
        onChange={(v) => onChangeAudioQuality(v as AudioQuality)}
        options={[
          { value: 'high', label: 'High (recommended)' },
          { value: 'balanced', label: 'Medium' },
          { value: 'saver', label: 'Low' },
        ]}
      />

      {(() => {
        const enc = computeAudioEncoding(audioQuality);
        const screen = computeScreenAudioEncoding();
        return (
          <SettingsRow
            label="What this sends"
            hint={
              <>
                Voice: <strong>{formatBitrate(enc.maxAverageBitrate)}</strong> · mono — your mic captures one channel, so stereo would only duplicate it.<br />
                Screen-share audio is separate and always <strong>{formatBitrate(screen.maxAverageBitrate)} · stereo</strong>, so game and music shares keep both channels.
              </>
            }
          />
        );
      })()}
    </>
  );
}
