import { useState, useEffect, useRef } from 'react';
import { deviceOptions } from '../../hooks/useMediaDevices';
import { useSetting } from '../../hooks/useSetting';
import type { AudioQuality } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { getMasterBus, getSharedAudioContext } from '../../lib/audioContext';
import { rmsOf, useMicAnalyser } from '../../lib/micLevel';
import { thresholdToPct, pctToThreshold } from '../../lib/audioGate';
import { DEFAULTS } from '../../lib/settings';
import { playSfx } from '../../lib/sfx';
import { computeAudioEncoding, computeScreenAudioEncoding, formatBitrate } from '../../webrtc/encodingParams';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { SegmentedRow } from './SegmentedRow';
import { ToggleRow } from './ToggleRow';
import { MicLevelMeter } from './MicMeter';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';
import type { SettingsModalProps } from './types';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';

const HOLD_TOGGLE = [
  { value: 'hold' as const, label: 'Hold' },
  { value: 'toggle' as const, label: 'Toggle' },
];

type AudioTabProps = Pick<SettingsModalProps, 'inputDevices' | 'outputDevices'>;

export function AudioTab({ inputDevices, outputDevices }: AudioTabProps): React.JSX.Element {
  const analyserNode = useMicAnalyser();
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
  const [deafenMode, onChangeDeafenMode] = useSetting('deafenMode');
  const [muteMode, onChangeMuteMode] = useSetting('muteMode');
  const [vadReleaseMs, onChangeVadReleaseMs] = useSetting('vadReleaseMs');
  const [vadThreshold, onChangeVadThreshold] = useSetting('vadThreshold');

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

  const outFillRef = useRef<HTMLDivElement>(null);
  const outTestRef = useRef<{ timer: ReturnType<typeof setInterval>; analyser: AnalyserNode; bus: AudioNode } | null>(null);
  const [outTesting, setOutTesting] = useState(false);

  const stopOutTest = (): void => {
    const t = outTestRef.current;
    if (!t) return;
    clearInterval(t.timer);
    try {
      t.bus.disconnect(t.analyser);
    } catch {
      // Already disconnected
    }
    outTestRef.current = null;
    if (outFillRef.current) outFillRef.current.style.width = '0%';
    setOutTesting(false);
  };
  useEffect(() => stopOutTest, []);

  const testSpeakers = (): void => {
    // playSfx, not playCue, and a fixed volume: a speaker test has to
    // work with every cue toggle off and the SFX volume at zero. It hits
    // the selected device by construction: the master bus is already
    // sinked to outputDeviceId.
    playSfx('join', 0.5);
    stopOutTest();
    const ctx = getSharedAudioContext();
    const bus = getMasterBus();
    if (!ctx || !bus) return;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    bus.connect(analyser); // fan-out tap; never connected onward
    const buf = new Uint8Array(analyser.fftSize);
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started >= 1200) {
        stopOutTest();
        return;
      }
      if (outFillRef.current) outFillRef.current.style.width = `${thresholdToPct(rmsOf(analyser, buf))}%`;
    }, 20);
    outTestRef.current = { timer, analyser, bus };
    setOutTesting(true);
  };

  const voiceEnc = computeAudioEncoding(audioQuality);
  const screenAudioEnc = computeScreenAudioEncoding();

  return (
    <>
      <SettingsCard id="section-devices" wide>
        <div className="devices-card">
          <div className="devices-card__half">
            <SettingsRow row={ROWS.inputDeviceId}>
              <CustomSelect
                value={inputDeviceId}
                onChange={onChangeInputDevice}
                options={deviceOptions(inputDevices)}
                className="settings-device-select"
              />
            </SettingsRow>

            <div className="devices-card__meter">
              <MicLevelMeter online={!!analyserNode} threshold={inputMode === 'voice' ? vadThreshold : undefined} />
              <button
                className={`seg-btn${micTestActive ? ' seg-btn--active' : ''}`}
                onClick={() => setMicTestActive((v) => !v)}
                disabled={!analyserNode && !micTestActive}
              >
                {micTestActive ? 'Stop' : 'Hear myself'}
              </button>
            </div>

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
          </div>

          <div className="devices-card__half">
            <SettingsRow row={ROWS.outputDeviceId}>
              <CustomSelect
                value={outputDeviceId}
                onChange={onChangeOutputDevice}
                options={deviceOptions(outputDevices)}
                className="settings-device-select"
              />
            </SettingsRow>

            <div className="devices-card__meter">
              <div className="mic-meter">
                <div className="mic-meter__track">
                  <div ref={outFillRef} className="mic-meter__fill" />
                </div>
                <span className="mic-meter__label">{outTesting ? 'Output' : 'Press Test'}</span>
              </div>
              <button className="seg-btn" onClick={testSpeakers}>
                Test
              </button>
            </div>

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
          </div>
        </div>
      </SettingsCard>

      <SettingsCard id="section-input-mode">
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

            <BindingRow row={ROWS.pushToTalkKey} />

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
      </SettingsCard>

      <SettingsCard id="section-processing">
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
      </SettingsCard>

      <SettingsCard id="section-voice-quality">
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
      </SettingsCard>

      <SettingsCard id="section-default-states">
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
      </SettingsCard>

      <SettingsCard id="section-audio-keybindings" wide>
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

        <BindingRow row={ROWS.muteKey} />
        <BindingRow row={ROWS.deafenKey} />
        <BindingRow row={ROWS.pushToTalkKey} />
        <BindingRow row={ROWS.leaveRoomKey} />
      </SettingsCard>
    </>
  );
}
