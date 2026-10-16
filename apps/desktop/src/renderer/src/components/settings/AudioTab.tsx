import { useState, useEffect, useRef } from 'react';
import { deviceOptions } from '../../hooks/useMediaDevices';
import { useSetting } from '../../hooks/useSetting';
import { CustomSelect } from '../CustomSelect';
import { getMasterBus, getSharedAudioContext } from '../../lib/audioContext';
import { rmsOf, useMicAnalyser } from '../../lib/micLevel';
import { thresholdToPct, pctToThreshold } from '../../lib/audioGate';
import { playSfx } from '../../lib/sfx';
import { computeAudioEncoding, computeScreenAudioEncoding, formatBitrate } from '../../webrtc/encodingParams';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { SegmentedRow } from './SegmentedRow';
import { HOLD_TOGGLE, VoiceKeybindsCard } from './KeybindCards';
import { ToggleRow } from './ToggleRow';
import { LevelGauge, setMeterLevel, useMicLevelBar } from './MicMeter';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';
import type { MediaDeviceOption } from '../../hooks/useMediaDevices';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';

interface AudioTabProps {
  inputDevices: MediaDeviceOption[];
  outputDevices: MediaDeviceOption[];
}

export function AudioTab({ inputDevices, outputDevices }: AudioTabProps): React.JSX.Element {
  const analyserNode = useMicAnalyser();
  const [inputDeviceId, onChangeInputDevice] = useSetting('inputDeviceId');
  const [outputDeviceId, onChangeOutputDevice] = useSetting('outputDeviceId');
  const [audioQuality] = useSetting('audioQuality');
  const [inputMode] = useSetting('inputMode');
  const [pttReleaseMs] = useSetting('pttReleaseMs');
  const [vadReleaseMs] = useSetting('vadReleaseMs');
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

  const micFillRef = useRef<HTMLDivElement>(null);
  useMicLevelBar(micFillRef);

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
    if (outFillRef.current) setMeterLevel(outFillRef.current, 0);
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
      if (outFillRef.current) setMeterLevel(outFillRef.current, thresholdToPct(rmsOf(analyser, buf)));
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
              <button
                className={`seg-btn${micTestActive ? ' seg-btn--active' : ''}`}
                onClick={() => setMicTestActive((v) => !v)}
                disabled={!analyserNode && !micTestActive}
              >
                {micTestActive ? 'Stop' : 'Hear'}
              </button>
              <span className="mic-meter__label">{analyserNode ? 'Live input' : 'Mic offline'}</span>
              <LevelGauge barRef={micFillRef} markerPct={inputMode === 'voice' ? thresholdToPct(vadThreshold) : undefined} />
            </div>

            <SliderRow
              row={ROWS.micVolume}
              slider={{
                min: 0,
                max: 2,
                step: 0.05,
                boostFrom: 1.0,
                markers: [0, 0.5, 1.0, 1.5, 2.0],
                labels: [
                  { value: 0, text: '0%' },
                  { value: 1.0, text: '100%' },
                  { value: 2.0, text: '200%' },
                ],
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
              <button className="seg-btn" onClick={testSpeakers}>
                Test
              </button>
              <span className="mic-meter__label">{outTesting ? 'Output' : 'Press Test'}</span>
              <LevelGauge barRef={outFillRef} />
            </div>

            <SliderRow
              row={ROWS.outputVolume}
              slider={{
                min: 0,
                max: 2,
                step: 0.05,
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
          </div>
        </div>
      </SettingsCard>

      <SettingsCard id="section-input-mode">
        <SegmentedRow
          row={ROWS.inputMode}
          options={[
            { value: 'voice', label: 'Voice' },
            { value: 'ptt', label: 'Push-to-Talk' },
          ]}
        />

        {inputMode === 'voice' && (
          <>
            <SettingsRow row={ROWS.vadThreshold}>
              <div className="slider-wrap">
                <UnifiedSensitivitySlider
                  value={thresholdToPct(vadThreshold)}
                  onChange={(pct) => onChangeVadThreshold(pctToThreshold(pct))}
                />
              </div>
            </SettingsRow>

            <SliderRow
              row={ROWS.vadReleaseMs}
              hint={<>{ROWS.vadReleaseMs.hint} <strong>Currently {vadReleaseMs} ms.</strong></>}
              slider={{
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
              row={ROWS.pttMode}
              options={HOLD_TOGGLE}
            />

            <BindingRow row={ROWS.pushToTalkKey} />

            <SliderRow
              row={ROWS.pttReleaseMs}
              hint={<>{ROWS.pttReleaseMs.hint} <strong>Currently {pttReleaseMs} ms.</strong></>}
              slider={{
                snapValues: [0, 100, 200, 300, 500, 750, 1000],
                labels: [
                  { value: 0, text: 'Off' },
                  { value: 300, text: 'Medium' },
                  { value: 1000, text: 'Long' },
                ],
              }}
            />
          </>
        )}
      </SettingsCard>

      <SettingsCard id="section-processing">
        <ToggleRow
          row={ROWS.noiseSuppression}
        />
        <ToggleRow
          row={ROWS.echoCancellation}
        />
        <ToggleRow
          row={ROWS.autoGainControl}
        />
        <ToggleRow
          row={ROWS.normalizeVoices}
        />
      </SettingsCard>

      <SettingsCard id="section-voice-quality">
        <SelectRow
          row={ROWS.audioQuality}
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
        />
        <ToggleRow
          row={ROWS.startDeafened}
        />
      </SettingsCard>

      <VoiceKeybindsCard id="section-audio-keybindings" wide />
    </>
  );
}
