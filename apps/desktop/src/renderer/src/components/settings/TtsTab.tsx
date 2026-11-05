import { useState } from 'react';
import { Play, Plus, X } from 'lucide-react';
import {
  PRONUNCIATIONS_MAX,
  PRONUNCIATION_SAY_AS_MAX,
  PRONUNCIATION_SAY_AS_RE,
  PRONUNCIATION_WORD_MAX,
  PRONUNCIATION_WORD_RE,
  SETTING_RANGES,
} from '@chickadee/shared';
import { CustomSelect } from '../CustomSelect';
import { useDraft } from '../../hooks/useDraft';
import { useSetting } from '../../hooks/useSetting';
import { useVoicePack } from '../../hooks/useVoicePack';
import { readSetting } from '../../lib/settings';
import { previewVoice } from '../../lib/tts';
import { KITTEN_VOICES, previewKittenVoice } from '../../lib/voiceOut';
import { VOICE_GROUPS } from '../../lib/voices';
import { TtsKeybindsCard } from './KeybindCards';
import { SettingsCard } from './SettingsCard';
import { SettingsRow } from './SettingsRow';
import { SliderRow } from './SliderRow';
import { ToggleRow } from './ToggleRow';
import { ROWS } from './settingsRows';

const wordError = (word: string, others: readonly { word: string }[]): string | null =>
  !PRONUNCIATION_WORD_RE.test(word)
    ? "Letters, digits, _ and ' only"
    : others.some((e) => e.word.toLowerCase() === word.toLowerCase())
      ? 'Already listed'
      : null;

const sayAsError = (sayAs: string): string | null =>
  sayAs.length > PRONUNCIATION_SAY_AS_MAX || !PRONUNCIATION_SAY_AS_RE.test(sayAs) ? 'Letters, spaces and - only' : null;

function PronunciationRow({ index }: { index: number }): React.JSX.Element {
  const [list, setList] = useSetting('pronunciations');
  const pack = useVoicePack();
  const entry = list[index]!;
  const others = list.filter((_, i) => i !== index);
  const edit = (patch: Partial<typeof entry>): void => setList(list.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const word = useDraft(entry.word, (word) => edit({ word }), { validate: (w) => wordError(w, others) });
  const sayAs = useDraft(entry.sayAs, (say) => edit({ sayAs: say }), { validate: sayAsError });
  const test = (): void => {
    if (pack.status?.state === 'ready') void previewKittenVoice(readSetting('speakForMeVoice'), entry.sayAs);
    else previewVoice(readSetting('voicePreference'), entry.sayAs);
  };
  return (
    <div className="pronunciations__row">
      <input className="input pronunciations__input" maxLength={PRONUNCIATION_WORD_MAX} aria-label="Word" title={word.error ?? undefined} {...word.inputProps} />
      <span className="pronunciations__arrow" aria-hidden>→</span>
      <input className="input pronunciations__input" maxLength={PRONUNCIATION_SAY_AS_MAX} aria-label="Say as" title={sayAs.error ?? undefined} {...sayAs.inputProps} />
      <button type="button" className="icon-btn" aria-label={`Test ${entry.word}`} onClick={test}>
        <Play size={14} />
      </button>
      <button type="button" className="icon-btn" aria-label={`Remove ${entry.word}`} onClick={() => setList(list.filter((_, i) => i !== index))}>
        <X size={14} />
      </button>
    </div>
  );
}

function AddPronunciation(): React.JSX.Element {
  const [list, setList] = useSetting('pronunciations');
  const [word, setWord] = useState('');
  const [sayAs, setSayAs] = useState('');
  const say = sayAs.trim();
  const ready = wordError(word, list) === null && say !== '' && sayAsError(say) === null;
  const add = (): void => {
    if (!ready) return;
    setList([...list, { word, sayAs: say }]);
    setWord('');
    setSayAs('');
  };
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') add();
  };
  return (
    <div className="mod-row">
      <input className="input mod-row__select" maxLength={PRONUNCIATION_WORD_MAX} placeholder="Word" aria-label="Word" value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={onKeyDown} />
      <input className="input mod-row__select" maxLength={PRONUNCIATION_SAY_AS_MAX} placeholder="Say as" aria-label="Say as" value={sayAs} onChange={(e) => setSayAs(e.target.value)} onKeyDown={onKeyDown} />
      <button type="button" className="icon-btn" aria-label="Add pronunciation" disabled={!ready} onClick={add}>
        <Plus size={14} />
      </button>
    </div>
  );
}

export function TtsTab(): React.JSX.Element {
  const [chatEnabled] = useSetting('chatEnabled');
  const [chatTtsEnabled] = useSetting('chatTtsEnabled');
  const [voicePreference, onChangeVoicePreference] = useSetting('voicePreference');
  const [speakForMeVoice, onChangeSpeakForMeVoice] = useSetting('speakForMeVoice');
  const [pronunciations] = useSetting('pronunciations');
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

      <SettingsCard id="section-pronunciations" wide>
        <SettingsRow row={ROWS.pronunciations} />
        {pronunciations.length < PRONUNCIATIONS_MAX ? (
          <AddPronunciation />
        ) : (
          <span className="hint">{PRONUNCIATIONS_MAX} is the limit</span>
        )}
        {pronunciations.length === 0 ? (
          <p className="hint pronunciations__empty">No words yet.</p>
        ) : (
          <div className="pronunciations">
            {pronunciations.map((e, i) => (
              <PronunciationRow key={e.word.toLowerCase()} index={i} />
            ))}
          </div>
        )}
      </SettingsCard>

      <TtsKeybindsCard id="section-tts-keybindings" />
    </>
  );
}
