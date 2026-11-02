// Generic TTS voice groups. Peers sync a generic group *id* (never a voice name) because each
// listener's installed Windows voices differ; each receiver maps it to the closest local voice
// by language, then by the voice's real gender.

import type { TtsVoice } from '../../../ipc/channels';

export interface VoiceGroup {
  /** Stable id synced between peers and persisted in settings. */
  id: string;
  /** Human label shown in the picker. */
  label: string;
  /** BCP-47 language prefix matched against `TtsVoice.lang`. */
  lang: string;
  /** Matched against `TtsVoice.gender`, and drives the pitch hint on a mismatch. */
  gender: 'male' | 'female';
}

/** '' (empty id) = "System Default": no preference, use the engine's default voice. */
export const VOICE_GROUPS: VoiceGroup[] = [
  { id: 'us-female', label: 'US English · Female', lang: 'en-US', gender: 'female' },
  { id: 'us-male', label: 'US English · Male', lang: 'en-US', gender: 'male' },
  { id: 'uk-female', label: 'UK English · Female', lang: 'en-GB', gender: 'female' },
  { id: 'uk-male', label: 'UK English · Male', lang: 'en-GB', gender: 'male' },
  { id: 'au-female', label: 'Australian English · Female', lang: 'en-AU', gender: 'female' },
  { id: 'au-male', label: 'Australian English · Male', lang: 'en-AU', gender: 'male' },
  { id: 'in-female', label: 'Indian English · Female', lang: 'en-IN', gender: 'female' },
  { id: 'in-male', label: 'Indian English · Male', lang: 'en-IN', gender: 'male' },
];

function normalizeLang(lang: string): string {
  return lang.toLowerCase().replace(/_/g, '-');
}

let voicesPromise: Promise<TtsVoice[]> | null = null;

/** The installed voices, fetched once; an empty list is not kept, so a later call retries. */
export function loadVoices(): Promise<TtsVoice[]> {
  return (voicesPromise ??= (async () => {
    const list = (await window.chickadee?.tts.voices().catch(() => undefined)) ?? [];
    if (!list.length) voicesPromise = null;
    return list;
  })());
}

/**
 * Map a synced group id to a voice id and pitch: language match → any English voice → any voice;
 * within that pool prefer a real gender match. '' voiceId means the system default voice.
 */
export function resolveVoice(groupId: string, voices: readonly TtsVoice[]): { voiceId: string; pitch: number } {
  const none = { voiceId: '', pitch: 1 };
  const group = VOICE_GROUPS.find((g) => g.id === groupId);
  if (!group) return none;

  const want = normalizeLang(group.lang);
  let pool = voices.filter((v) => normalizeLang(v.lang).startsWith(want));
  if (!pool.length) pool = voices.filter((v) => normalizeLang(v.lang).startsWith('en'));
  if (!pool.length) pool = [...voices];
  if (!pool.length) return none;

  const match = pool.find((v) => v.gender === group.gender);
  if (match) return { voiceId: match.id, pitch: 1 };
  // Pitch keeps the two genders distinct when only the other gender is installed.
  return { voiceId: pool[0].id, pitch: group.gender === 'male' ? 0.85 : 1.15 };
}
