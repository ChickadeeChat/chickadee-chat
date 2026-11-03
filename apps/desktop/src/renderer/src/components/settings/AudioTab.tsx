import { useState, useEffect, useRef } from 'react';
import { SETTING_RANGES } from '@chickadee/shared';
import { deviceOptions, useMediaDevices } from '../../hooks/useMediaDevices';
import { useSetting } from '../../hooks/useSetting';
import { CustomSelect } from '../CustomSelect';
import { getMasterBus, getSharedAudioContext } from '../../lib/audioContext';
import { holdMic } from '../../lib/localCapture';
import { rmsOf, useMicAnalyser } from '../../lib/micLevel';
import { thresholdToPct } from '../../lib/audioGate';
import { playSfx } from '../../lib/sfx';
import { computeAudioEncoding, computeScreenAudioEncoding, formatBitrate } from '../../webrtc/encodingParams';
import { SettingsCard, SettingsCardStack } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SelectRow } from './SelectRow';
import { SliderRow } from './SliderRow';
import { SegmentedRow } from './SegmentedRow';
import { HOLD_TOGGLE, VoiceKeybindsCard } from './KeybindCards';
import { ToggleRow } from './ToggleRow';
import { LevelGauge, setMeterLevel, useMicLevelBar } from './MicMeter';
import { UnifiedSensitivitySlider } from './UnifiedSensitivitySlider';
import { HoldTimeSlider, MicVolumeSlider, OutputVolumeSlider } from './audioSliders';
import { INPUT_MODE_LABELS } from '../../lib/inputModes';
import { BindingRow } from './BindingRow';
import { ROWS } from './settingsRows';
import { useVoicePack } from '../../hooks/useVoicePack';
import { KITTEN_VOICES, previewKittenVoice } from '../../lib/voiceOut';

export function AudioTab(): React.JSX.Element {
  // The mic test, the meter and the sensitivity bar need a live mic, so this tab
  // keeps one open outside a room; no other Settings tab opens it.
  useEffect(() => holdMic(), []);
  const { inputs, outputs, defaultInput, defaultOutput } = useMediaDevices();
  const analyserNode = useMicAnalyser();
  const [inputDeviceId, onChangeInputDevice] = useSetting('inputDeviceId');
  const [outputDeviceId, onChangeOutputDevice] = useSetting('outputDeviceId');
  const [audioQuality] = useSetting('audioQuality');
  const [inputMode] = useSetting('inputMode');
  const [pttReleaseMs] = useSetting('pttReleaseMs');
  const [vadReleaseMs] = useSetting('vadReleaseMs');
  const [vadThreshold] = useSetting('vadThreshold');

  const [speakForMeVoice, onChangeSpeakForMeVoice] = useSetting('speakForMeVoice');
  const pack = useVoicePack();
  const packReady = pack.status?.state === 'ready';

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
                options={deviceOptions(inputs, defaultInput)}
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

            <SettingsRow row={ROWS.micVolume}>
              <div className="slider-wrap">
                <MicVolumeSlider />
              </div>
            </SettingsRow>
          </div>

          <div className="devices-card__half">
            <SettingsRow row={ROWS.outputDeviceId}>
              <CustomSelect
                value={outputDeviceId}
                onChange={onChangeOutputDevice}
                options={deviceOptions(outputs, defaultOutput)}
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

            <SettingsRow row={ROWS.outputVolume}>
              <div className="slider-wrap">
                <OutputVolumeSlider />
              </div>
            </SettingsRow>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard id="section-input-mode">
        <SegmentedRow
          row={ROWS.inputMode}
          options={(['voice', 'ptt'] as const).map((value) => ({ value, label: INPUT_MODE_LABELS[value] }))}
        />

        {inputMode === 'voice' && (
          <>
            <SettingsRow row={ROWS.vadThreshold}>
              <div className="slider-wrap">
                <UnifiedSensitivitySlider />
              </div>
            </SettingsRow>

            <SettingsRow
              row={ROWS.vadReleaseMs}
              hint={<>{ROWS.vadReleaseMs.hint} <strong>Currently {vadReleaseMs} ms.</strong></>}
            >
              <div className="slider-wrap">
                <HoldTimeSlider />
              </div>
            </SettingsRow>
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
        <SegmentedRow
          row={ROWS.noiseSuppression}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'standard', label: 'Standard' },
            { value: 'strong', label: 'Strong' },
          ]}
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

      <SettingsCardStack>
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
      </SettingsCardStack>

      <SettingsCard id="section-speak-for-me">
        <SettingsRow row={ROWS.voicePack}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            {pack.status?.error && pack.status.state === 'missing' && <span className="hint">{pack.status.error}</span>}
            <button
              className="seg-btn"
              onClick={() => void (packReady ? pack.remove() : pack.download())}
              disabled={!pack.status || pack.status.state === 'downloading'}
            >
              {pack.status?.state === 'downloading'
                ? `${Math.floor((pack.status.received / Math.max(1, pack.status.bytes)) * 100)}%`
                : packReady
                  ? 'Remove'
                  : 'Download'}
            </button>
          </div>
        </SettingsRow>
        <ToggleRow row={ROWS.speakForMe} disabled={!packReady} />
        <SettingsRow row={ROWS.speakForMeVoice} disabled={!packReady}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <CustomSelect
              value={speakForMeVoice}
              onChange={(v) => onChangeSpeakForMeVoice(KITTEN_VOICES.find((k) => k.id === v)?.id ?? 'Julian')}
              options={KITTEN_VOICES.map((k) => ({
                value: k.id,
                label: `${k.id} · ${k.gender === 'female' ? 'Female' : 'Male'}`,
              }))}
              className="settings-device-select"
            />
            <button className="seg-btn" onClick={() => void previewKittenVoice(speakForMeVoice)}>
              Test
            </button>
          </div>
        </SettingsRow>
        <SliderRow
          row={ROWS.speakForMeRate}
          disabled={!packReady}
          slider={{
            min: SETTING_RANGES.speakForMeRate[0],
            max: SETTING_RANGES.speakForMeRate[1],
            step: 0.05,
            markers: [0.8, 1, 1.3],
            labels: [
              { value: 0.8, text: '0.8x' },
              { value: 1, text: '1x' },
              { value: 1.3, text: '1.3x' },
            ],
          }}
        />
        <ToggleRow row={ROWS.speakForMeOnlyMuted} disabled={!packReady} />
        <ToggleRow row={ROWS.speakForMeHearSelf} disabled={!packReady} />
      </SettingsCard>

      <VoiceKeybindsCard id="section-audio-keybindings" wide />
    </>
  );
}
