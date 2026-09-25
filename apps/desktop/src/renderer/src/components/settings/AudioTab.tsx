import { useState, useEffect } from 'react';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSetting } from '../../hooks/useSetting';
import type { AudioQuality } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { getMasterBus } from '../../lib/audioContext';
import { thresholdToPct, pctToThreshold } from '../../lib/audioGate';
import { DEFAULTS } from '../../lib/settings';
import { playSfx } from '../../lib/sfx';
import { computeAudioEncoding, computeScreenAudioEncoding, formatBitrate } from '../../webrtc/encodingParams';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { MicLevelMeter } from './MicMeter';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';
import type { SettingsModalProps } from './types';
import { ROWS } from './settingsRows';

const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

type AudioTabProps = Pick<
  SettingsModalProps,
  | 'inputDevices' | 'outputDevices'
  | 'midiAvailable' | 'midiLearnTarget' | 'onChangeMidiLearnTarget'
  | 'analyserNode'
> & {
  micBars: React.MutableRefObject<Set<HTMLDivElement>>;
};

export function AudioTab({
  inputDevices,
  outputDevices,
  analyserNode,
  micBars,
  midiAvailable,
  midiLearnTarget,
  onChangeMidiLearnTarget,
}: AudioTabProps): React.JSX.Element {
  const [inputDeviceId, onChangeInputDevice] = useSetting('inputDeviceId');
  const [noiseSuppression, onChangeNoiseSuppression] = useSetting('noiseSuppression');
  const [echoCancellation, onChangeEchoCancellation] = useSetting('echoCancellation');
  const [autoGainControl, onChangeAutoGainControl] = useSetting('autoGainControl');
  const [outputDeviceId, onChangeOutputDevice] = useSetting('outputDeviceId');
  const [audioQuality, onChangeAudioQuality] = useSetting('audioQuality');
  const [inputMode, onChangeInputMode] = useSetting('inputMode');
  const [micVolume, onChangeMicVolume] = useSetting('micVolume');
  const [normalizeVoices, onChangeNormalizeVoices] = useSetting('normalizeVoices');
  const [outputVolume, onChangeOutputVolume] = useSetting('outputVolume');
  const [pttMode, onChangePttMode] = useSetting('pttMode');
  const [pttReleaseMs, onChangePttReleaseMs] = useSetting('pttReleaseMs');
  const [startMuted, onChangeStartMuted] = useSetting('startMuted');
  const [startDeafened, onChangeStartDeafened] = useSetting('startDeafened');
  const [pushToTalkKey, onChangePushToTalkKey] = useSetting('pushToTalkKey');
  const [deafenKey, onChangeDeafenKey] = useSetting('deafenKey');
  const [deafenMode, onChangeDeafenMode] = useSetting('deafenMode');
  const [muteKey, onChangeMuteKey] = useSetting('muteKey');
  const [muteMode, onChangeMuteMode] = useSetting('muteMode');
  const [leaveRoomKey, onChangeLeaveRoomKey] = useSetting('leaveRoomKey');
  const [vadReleaseMs, onChangeVadReleaseMs] = useSetting('vadReleaseMs');
  const [vadThreshold, onChangeVadThreshold] = useSetting('vadThreshold');
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();

  const [micTestActive, setMicTestActive] = useState(false);

  useEffect(() => {
    if (!micTestActive || !analyserNode) return;
    const bus = getMasterBus();
    if (!bus) return;
    try {
      analyserNode.connect(bus);
    } catch {
      // Audio node connection safety
    }
    return () => {
      try {
        analyserNode.disconnect(bus);
      } catch {
        // Disconnect safety
      }
    };
  }, [micTestActive, analyserNode]);

  const voiceEnc = computeAudioEncoding(audioQuality);
  const screenAudioEnc = computeScreenAudioEncoding();

  return (
    <>
      <SettingsSection id="section-devices" />

      <SettingsRow row={ROWS.inputDeviceId}>
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          <button
            className={`seg-btn${micTestActive ? ' seg-btn--active' : ''}`}
            onClick={() => setMicTestActive((v) => !v)}
            disabled={!analyserNode && !micTestActive}
          >
            {micTestActive ? 'Stop' : 'Test'}
          </button>
          <CustomSelect
            value={inputDeviceId}
            onChange={onChangeInputDevice}
            options={[
              { value: '', label: 'System Default' },
              ...inputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
            ]}
            className="settings-device-select"
          />
        </div>
      </SettingsRow>

      {micTestActive && (
        <SettingsRow
          nested
          label="Mic test"
          hint="Speak to test your input. Audio is played back through your speakers."
        >
          <div style={{ width: '220px', flexShrink: 0 }}>
            <MicLevelMeter bars={micBars} online={!!analyserNode} />
          </div>
        </SettingsRow>
      )}

      <SliderRow
        row={ROWS.micVolume}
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
            { value: 1.0, text: '100%' },
            { value: 2.0, text: '200%' },
          ],
          defaultValue: DEFAULTS.micVolume,
          snapThreshold: 0.08,
        }}
      />

      <SettingsRow row={ROWS.outputDeviceId}>
        <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
          {/* playSfx, not playCue, and a fixed volume: a speaker test has to
              work with every cue toggle off and the SFX volume at zero. It hits
              the selected device by construction — the master bus is already
              sinked to outputDeviceId. */}
          <button className="seg-btn" onClick={() => playSfx('join', 0.5)}>
            Test
          </button>
          <CustomSelect
            value={outputDeviceId}
            onChange={onChangeOutputDevice}
            options={[
              { value: '', label: 'System Default' },
              ...outputDevices.map((d) => ({ value: d.deviceId, label: d.label })),
            ]}
            className="settings-device-select"
          />
        </div>
      </SettingsRow>

      <SliderRow
        row={ROWS.outputVolume}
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
          defaultValue: DEFAULTS.outputVolume,
          snapThreshold: 0.04,
        }}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-input-mode" />

      <SegmentedRow
        row={ROWS.inputMode}
        value={inputMode}
        onChange={onChangeInputMode}
        options={[
          { value: 'voice', label: 'Voice' },
          { value: 'ptt', label: 'Push-to-Talk' },
        ]}
      />

      {inputMode === 'voice' && (
        <>
          <SettingsRow row={ROWS.vadThreshold}>
            <UnifiedSensitivitySlider
              value={thresholdToPct(vadThreshold)}
              onChange={(pct) => onChangeVadThreshold(pctToThreshold(pct))}
              bars={micBars}
            />
          </SettingsRow>

          <SliderRow
            row={ROWS.vadReleaseMs}
            hint={<>{ROWS.vadReleaseMs.hint} <strong>Currently {vadReleaseMs} ms.</strong></>}
            slider={{
              value: vadReleaseMs,
              onChange: onChangeVadReleaseMs,
              snapValues: [100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000],
              labels: [
                { value: 100, text: 'Short' },
                { value: 1000, text: 'Medium' },
                { value: 3000, text: 'Long' },
              ],
              defaultValue: DEFAULTS.vadReleaseMs,
            }}
          />
        </>
      )}

      {inputMode === 'ptt' && (
        <>
          <SegmentedRow
            row={ROWS.pttMode}
            value={pttMode}
            onChange={onChangePttMode}
            options={HOLD_TOGGLE}
          />

          <SettingsRow row={ROWS.pushToTalkKey}>
            <div className="kb-position-row">
              <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" conflict={conflictFor('pushToTalkKey')} />
              <MidiLearnControl
                bindingId="pushToTalkKey"
                label="push-to-talk"
                learnTarget={midiLearnTarget}
                onChangeLearnTarget={onChangeMidiLearnTarget}
                available={midiAvailable}
                conflict={midiConflictFor('pushToTalkKey')}
              />
            </div>
          </SettingsRow>

          <SliderRow
            row={ROWS.pttReleaseMs}
            hint={<>{ROWS.pttReleaseMs.hint} <strong>Currently {pttReleaseMs} ms.</strong></>}
            slider={{
              value: pttReleaseMs,
              onChange: onChangePttReleaseMs,
              snapValues: [0, 100, 200, 300, 500, 750, 1000],
              labels: [
                { value: 0, text: 'Off' },
                { value: 300, text: 'Medium' },
                { value: 1000, text: 'Long' },
              ],
              defaultValue: DEFAULTS.pttReleaseMs,
            }}
          />
        </>
      )}

      <hr className="settings-divider" />
      <SettingsSection id="section-processing" />

      <ToggleRow
        row={ROWS.noiseSuppression}
        value={noiseSuppression}
        onChange={onChangeNoiseSuppression}
      />
      <ToggleRow
        row={ROWS.echoCancellation}
        value={echoCancellation}
        onChange={onChangeEchoCancellation}
      />
      <ToggleRow
        row={ROWS.autoGainControl}
        value={autoGainControl}
        onChange={onChangeAutoGainControl}
      />
      <ToggleRow
        row={ROWS.normalizeVoices}
        value={normalizeVoices}
        onChange={onChangeNormalizeVoices}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-voice-quality" />

      <SelectRow
        row={ROWS.audioQuality}
        value={audioQuality}
        onChange={(v) => onChangeAudioQuality(v as AudioQuality)}
        options={[
          { value: 'high', label: 'High (recommended)' },
          { value: 'balanced', label: 'Medium' },
          { value: 'saver', label: 'Low' },
        ]}
      />

      <SettingsRow
        label="Sends"
        hint="Screen-share audio is fixed. Quality applies only to your voice."
      >
        <div className="settings-sends">
          <span className="settings-sends__when">Voice</span>
          <strong>{formatBitrate(voiceEnc.maxAverageBitrate)} · mono</strong>
          <span className="settings-sends__when">Screen audio</span>
          <strong>{formatBitrate(screenAudioEnc.maxAverageBitrate)} · stereo</strong>
        </div>
      </SettingsRow>

      <hr className="settings-divider" />
      <SettingsSection id="section-default-states" />

      <ToggleRow
        row={ROWS.startMuted}
        value={startMuted}
        onChange={onChangeStartMuted}
      />
      <ToggleRow
        row={ROWS.startDeafened}
        value={startDeafened}
        onChange={onChangeStartDeafened}
      />

      <hr className="settings-divider" />
      <SettingsSection id="section-audio-keybindings" />

      <SegmentedRow
        row={ROWS.muteMode}
        value={muteMode}
        onChange={onChangeMuteMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        row={ROWS.deafenMode}
        value={deafenMode}
        onChange={onChangeDeafenMode}
        options={HOLD_TOGGLE}
      />
      <SegmentedRow
        row={ROWS.pttMode}
        value={pttMode}
        onChange={onChangePttMode}
        options={HOLD_TOGGLE}
      />

      <SettingsRow row={ROWS.muteKey}>
        <div className="kb-position-row">
          <KeybindRow value={muteKey} onChange={onChangeMuteKey} clearLabel="Mute keybind" conflict={conflictFor('muteKey')} />
          <MidiLearnControl
            bindingId="muteKey"
            label="mute"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            conflict={midiConflictFor('muteKey')}
          />
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.deafenKey}>
        <div className="kb-position-row">
          <KeybindRow value={deafenKey} onChange={onChangeDeafenKey} clearLabel="Deafen keybind" conflict={conflictFor('deafenKey')} />
          <MidiLearnControl
            bindingId="deafenKey"
            label="deafen"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            conflict={midiConflictFor('deafenKey')}
          />
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.pushToTalkKey}>
        <div className="kb-position-row">
          <KeybindRow value={pushToTalkKey} onChange={onChangePushToTalkKey} clearLabel="Push-to-talk keybind" conflict={conflictFor('pushToTalkKey')} />
          <MidiLearnControl
            bindingId="pushToTalkKey"
            label="push-to-talk"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            conflict={midiConflictFor('pushToTalkKey')}
          />
        </div>
      </SettingsRow>
      <SettingsRow row={ROWS.leaveRoomKey}>
        <div className="kb-position-row">
          <KeybindRow value={leaveRoomKey} onChange={onChangeLeaveRoomKey} clearLabel="Leave room keybind" conflict={conflictFor('leaveRoomKey')} />
          <MidiLearnControl
            bindingId="leaveRoomKey"
            label="leave room"
            learnTarget={midiLearnTarget}
            onChangeLearnTarget={onChangeMidiLearnTarget}
            available={midiAvailable}
            conflict={midiConflictFor('leaveRoomKey')}
          />
        </div>
      </SettingsRow>
    </>
  );
}
