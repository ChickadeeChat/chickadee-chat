import { useEffect } from 'react';
import { SETTING_RANGES, type KittenStockVoice, type KittenVoice, type PersistedSettings } from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { useSetting } from '../../hooks/useSetting';
import { isKittenVoice, KITTEN_STOCK_VOICES, KITTEN_VOICES, kittenVoice } from '../../lib/kittenVoices';
import { stopSpeechPreview, testPackVoice, testWindowsVoice, useSpeechPreview } from '../../lib/speechPreview';
import { downloadVoicePack, removeVoicePack, useSpeechStatus } from '../../lib/speechStatus';
import { readsChatAloud } from '../../lib/ttsTriggers';
import { VOICE_GROUPS } from '../../lib/voices';
import { TtsKeybindsCard } from './KeybindCards';
import { PronunciationsCard } from './PronunciationsCard';
import { SettingsCard } from './SettingsCard';
import { SegmentedRow } from './SegmentedRow';
import { SelectRow } from './SelectRow';
import { SettingsRow } from './SettingsRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

const voiceOptions = <V extends string>(voices: Record<V, { gender: string }>): { value: V; label: string }[] =>
  (Object.keys(voices) as V[]).map((id) => ({ value: id, label: `${id} · ${voices[id].gender === 'female' ? 'Female' : 'Male'}` }));
const kittenOptions: { value: KittenVoice; label: string }[] = [...voiceOptions(KITTEN_VOICES), { value: 'Custom', label: 'Custom' }];
const stockOptions: { value: KittenStockVoice; label: string }[] = voiceOptions(KITTEN_STOCK_VOICES);
const HEAR_SAMPLE = 'This is how messages will be read to you.';
const ENGINE_FAILED = "Voice engine didn't start";

function TestButton({ id, test }: { id: string; test: (id: string) => void }): React.JSX.Element {
  const playing = useSpeechPreview(id);
  return (
    <button className="seg-btn" onClick={() => (playing ? stopSpeechPreview() : test(id))}>
      {playing ? 'Stop' : 'Test'}
    </button>
  );
}

export function TtsTab(): React.JSX.Element {
  const [chatEnabled] = useSetting('chatEnabled');
  const [chatTts] = useSetting('chatTts');
  const [voicePreference, onChangeVoicePreference] = useSetting('voicePreference');
  const [speakForMeVoice, onChangeSpeakForMeVoice] = useSetting('speakForMeVoice');
  const [chatTtsVoice, onChangeChatTtsVoice] = useSetting('chatTtsVoice');
  const [ttsRate] = useSetting('ttsRate');
  const pack = useSpeechStatus((s) => s?.pack ?? null);
  const engineFailed = useSpeechStatus((s) => s?.engine === 'failed');
  const packReady = pack?.state === 'ready';
  // A pack already on disk stays removable.
  const noPackUrl = !window.chickadee?.voicePackHost && !packReady;
  const ttsOff = !readsChatAloud(chatEnabled, chatTts);
  useEffect(() => stopSpeechPreview, []);

  return (
    <>
      <SettingsCard id="section-tts-read">
        <SegmentedRow
          row={ROWS.chatTts}
          disabled={!chatEnabled}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'mentions', label: 'Mentions only' },
            { value: 'all', label: 'Every message' },
          ]}
        />

        <ToggleRow row={ROWS.chatTtsSpeakOwnMessages} disabled={ttsOff} />

        <ToggleRow row={ROWS.chatTtsSpeakWhenFocused} disabled={ttsOff} />

        <ToggleRow row={ROWS.chatTtsSpeakName} disabled={ttsOff} />

        <ToggleRow row={ROWS.presenceTtsEnabled} />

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

        <SliderRow
          row={ROWS.ttsRate}
          slider={{
            min: SETTING_RANGES.ttsRate[0],
            max: SETTING_RANGES.ttsRate[1],
            step: 0.05,
            markers: [0.5, 1, 1.5, 2],
            labels: [
              { value: 0.5, text: '0.5x' },
              { value: 1, text: '1x' },
              { value: 1.5, text: '1.5x' },
              { value: 2, text: '2x' },
            ],
          }}
        />

        <SettingsRow
          row={ROWS.chatTtsVoice}
          hint={
            !packReady
              ? noPackUrl
                ? undefined
                : `${ROWS.chatTtsVoice.hint} Download the voice pack for more voices.`
              : engineFailed && isKittenVoice(chatTtsVoice)
                ? ENGINE_FAILED
                : undefined
          }
        >
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <CustomSelect
              value={chatTtsVoice}
              onChange={(v) => onChangeChatTtsVoice(v as PersistedSettings['chatTtsVoice'])}
              options={[
                { value: '', label: 'Their own choice' },
                ...VOICE_GROUPS.map((g) => ({ value: g.id, label: g.label })),
                // A stored pack voice stays listed without the pack: it then reads in a Windows voice of its gender.
                ...kittenOptions.filter((o) => packReady || o.value === chatTtsVoice),
              ]}
              className="settings-device-select"
            />
            {chatTtsVoice !== '' && (
              <TestButton
                id="chatTtsVoice"
                test={(id) =>
                  isKittenVoice(chatTtsVoice) && packReady
                    ? testPackVoice(id, chatTtsVoice, HEAR_SAMPLE, ttsRate)
                    : testWindowsVoice(id, isKittenVoice(chatTtsVoice) ? kittenVoice(chatTtsVoice).gender : chatTtsVoice, HEAR_SAMPLE)
                }
              />
            )}
          </div>
        </SettingsRow>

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
            <TestButton id="voicePreference" test={(id) => testWindowsVoice(id, voicePreference)} />
          </div>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard id="section-tts-speak">
        <SettingsRow row={ROWS.voicePack} disabled={noPackUrl} hint={noPackUrl ? 'Not available in this build.' : undefined}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            {pack?.error && pack.state === 'missing' && <span className="hint">{pack.error}</span>}
            <button
              className="seg-btn"
              onClick={() => void (packReady ? removeVoicePack() : downloadVoicePack())}
              disabled={!pack || pack.state === 'downloading'}
            >
              {pack?.state === 'downloading'
                ? `${Math.floor((pack.received / Math.max(1, pack.bytes)) * 100)}%`
                : packReady
                  ? 'Remove'
                  : 'Download'}
            </button>
          </div>
        </SettingsRow>
        <ToggleRow row={ROWS.speakForMe} disabled={!packReady} hint={engineFailed ? ENGINE_FAILED : undefined} />
        <ToggleRow row={ROWS.speakForMeOnlyMuted} disabled={!packReady} />
        <ToggleRow row={ROWS.speakForMeHearSelf} disabled={!packReady} />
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
        <SettingsRow row={ROWS.speakForMeVoice} disabled={!packReady}>
          <div style={{ display: 'flex', gap: 'var(--s-2)', alignItems: 'center' }}>
            <CustomSelect
              value={speakForMeVoice}
              onChange={(v) => onChangeSpeakForMeVoice(v as KittenVoice)}
              options={kittenOptions}
              className="settings-device-select"
            />
            <TestButton id="speakForMeVoice" test={(id) => testPackVoice(id, speakForMeVoice)} />
          </div>
        </SettingsRow>
        {(speakForMeVoice === 'Custom' || chatTtsVoice === 'Custom') && (
          <>
            <SelectRow row={ROWS.customVoiceA} options={stockOptions} disabled={!packReady} />
            <SelectRow row={ROWS.customVoiceB} options={stockOptions} disabled={!packReady} />
            <SliderRow
              row={ROWS.customVoiceBlend}
              disabled={!packReady}
              slider={{
                min: SETTING_RANGES.customVoiceBlend[0],
                max: SETTING_RANGES.customVoiceBlend[1],
                step: 0.05,
                markers: [0, 0.5, 1],
                labels: [
                  { value: 0, text: 'A' },
                  { value: 0.5, text: '50/50' },
                  { value: 1, text: 'B' },
                ],
              }}
            />
          </>
        )}
      </SettingsCard>

      <PronunciationsCard />

      <TtsKeybindsCard id="section-tts-keybindings" />
    </>
  );
}
