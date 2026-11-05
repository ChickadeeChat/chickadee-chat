import { SETTING_RANGES } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { useSetting } from '../../hooks/useSetting';
import { useVoicePack } from '../../hooks/useVoicePack';
import { previewVoice } from '../../lib/tts';
import { KITTEN_VOICES, previewKittenVoice } from '../../lib/voiceOut';
import { VOICE_GROUPS } from '../../lib/voices';
import { TtsKeybindsCard } from './KeybindCards';
import { PronunciationsCard } from './PronunciationsCard';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

export function TtsTab(): React.JSX.Element {
  const [chatEnabled] = useSetting('chatEnabled');
  const [chatTtsEnabled] = useSetting('chatTtsEnabled');
  const [voicePreference, onChangeVoicePreference] = useSetting('voicePreference');
  const [speakForMeVoice, onChangeSpeakForMeVoice] = useSetting('speakForMeVoice');
  const pack = useVoicePack();
  const packReady = pack.status?.state === 'ready';
  const ttsOff = !chatEnabled || !chatTtsEnabled;

  return (
    <>
      <SettingsCard id="section-tts-read">
        <ToggleRow row={ROWS.chatTtsEnabled} disabled={!chatEnabled} />

        <ToggleRow row={ROWS.chatTtsSpeakOwnMessages} disabled={ttsOff} />

        <ToggleRow row={ROWS.chatTtsSpeakWhenFocused} disabled={ttsOff} />

        <ToggleRow row={ROWS.chatTtsSpeakName} disabled={ttsOff} />

        <SliderRow
          row={ROWS.ttsVolume}
          slider={{
            min: SETTING_RANGES.ttsVolume[0],
            max: SETTING_RANGES.ttsVolume[1],
            step: 0.05,
            markers: [0, 0.25, 0.5, 0.75, 1],
            labels: [
              { value: 0, text: '0%' },
              { value: 0.25, text: '25%' },
              { value: 0.5, text: '50%' },
              { value: 0.75, text: '75%' },
              { value: 1, text: '100%' },
            ],
          }}
        />

        <SettingsRow row={ROWS.voicePreference}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <CustomSelect
              value={voicePreference}
              onChange={(v) => onChangeVoicePreference(VOICE_GROUPS.find((g) => g.id === v)?.id ?? '')}
              options={[
                { value: '', label: 'Default' },
                ...VOICE_GROUPS.map((c) => ({ value: c.id, label: c.label })),
              ]}
              className="settings-device-select"
            />
            <button className="seg-btn" onClick={() => previewVoice(voicePreference)}>
              Test
            </button>
          </div>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="section-tts-speak">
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

      <PronunciationsCard />

      <TtsKeybindsCard id="section-tts-keybindings" />
    </>
  );
}
