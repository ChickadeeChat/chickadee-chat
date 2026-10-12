import type { CustomSfxSlot, PersistedSettings } from '@chickadee/shared';
import { getSharedAudioContext, getMasterBus } from './audioContext';
import { readSetting } from './settings';

export type SfxType =
  | 'join'
  | 'leave'
  | 'mute'
  | 'unmute'
  | 'mute-other'
  | 'chat'
  | 'chat-mention'
  | 'deafen'
  | 'undeafen'
  | 'transmit-open'
  | 'transmit-close'
  | 'ptt-blocked'
  | 'kicked'
  | 'locked'
  | 'unlocked'
  | 'chat-unlocked'
  | 'ownership'
  | 'spotlight-claim'
  | 'spotlight-lose'
  | 'screen-share-start'
  | 'screen-share-stop'
  | 'transfer-done'
  | 'transfer-failed'
  | 'shared-folder-download'
  | 'connection-warn'
  | 'connection-lost'
  | 'connection-restored'
  | 'space-join'
  | 'space-leave';

/** One synthesized tone: an oscillator with an exponential-decay gain envelope. */
interface Tone {
  /** Oscillator wave shape. */
  type?: OscillatorType;
  /** Start frequency (Hz). */
  freq: number;
  /** Optional exponential frequency sweep target (Hz). */
  rampTo?: number;
  /** Sweep length (s); defaults to the tone duration. */
  rampTime?: number;
  /** Start offset (s) from the cue's start, for multi-tone sequences. */
  at?: number;
  /**
   * Fade-in length (s) before the decay begins; defaults to 0 (instant attack).
   * An instant attack on a loud, high-register tone clicks audibly, so the bell
   * layers of the presence cues soften it — every other recipe omits this.
   */
  attack?: number;
  /** Envelope length (s): peak → silence, then the oscillator stops. */
  duration: number;
  /** Envelope peak gain. */
  peak: number;
}

/**
 * The synth recipe per cue. Values are exact translations of the original
 * hand-rolled oscillators — tweak sounds here, not in playTone.
 */
const RECIPES: Record<SfxType, Tone[]> = {
  // A layered bell rising a perfect fifth, A5 → E6, each note shadowed by a
  // quiet triangle harmonic for shimmer. Deliberately the only cue that layers
  // oscillators, the only one above 1200 Hz, and the longest (~530 ms) — missing
  // someone's arrival was the whole reason presence events got reworked, and
  // three axes of contrast are what make it stand out from the other 23 cues.
  join: [
    { freq: 880, attack: 0.008, duration: 0.2, peak: 0.3 },
    { type: 'triangle', freq: 1318.51, attack: 0.008, duration: 0.16, peak: 0.09 },
    { freq: 1318.51, at: 0.11, attack: 0.008, duration: 0.42, peak: 0.3 },
    { type: 'triangle', freq: 1760, at: 0.11, attack: 0.01, duration: 0.26, peak: 0.07 },
  ],
  // Deliberately NOT a mirror of `join` (the two used to be the same pair of
  // pitches in reverse, which the ear can't tell apart): one soft note falling a
  // minor third, quieter and shorter. A departure should register without
  // competing with an arrival for attention.
  leave: [
    { freq: 659.25, rampTo: 493.88, rampTime: 0.28, attack: 0.01, duration: 0.34, peak: 0.22 },
    { type: 'triangle', freq: 987.77, attack: 0.01, duration: 0.12, peak: 0.05 },
  ],
  // Warm ambient chime — soft ascending triad with gentle attack and subtle shimmer.
  'space-join': [
    { freq: 349.23, attack: 0.02, duration: 0.35, peak: 0.25 },
    { freq: 440, at: 0.08, attack: 0.02, duration: 0.4, peak: 0.28 },
    { freq: 523.25, at: 0.16, attack: 0.02, duration: 0.5, peak: 0.3 },
    { type: 'triangle', freq: 1046.5, at: 0.16, attack: 0.02, duration: 0.35, peak: 0.06 },
  ],
  // Smooth warm descending resolution — calming mid-register chord descent.
  'space-leave': [
    { freq: 523.25, rampTo: 440, rampTime: 0.2, attack: 0.02, duration: 0.35, peak: 0.25 },
    { freq: 349.23, at: 0.1, rampTo: 261.63, rampTime: 0.25, attack: 0.02, duration: 0.4, peak: 0.25 },
    { type: 'triangle', freq: 174.61, at: 0.1, attack: 0.02, duration: 0.3, peak: 0.08 },
  ],
  // Very short descending click.
  mute: [{ freq: 400, rampTo: 150, duration: 0.08, peak: 0.5 }],
  // Very short ascending chirp.
  unmute: [{ freq: 300, rampTo: 800, duration: 0.08, peak: 0.5 }],
  // Two quick muted "thunks" (triangle, low) — distinct from the self
  // mute/unmute sine chirps so muting someone else sounds different.
  'mute-other': [
    { type: 'triangle', freq: 330, duration: 0.06, peak: 0.45 },
    { type: 'triangle', freq: 220, at: 0.07, duration: 0.06, peak: 0.45 },
  ],
  // Gentle water bubble/pop (fast sweep, slightly longer tail).
  chat: [{ freq: 600, rampTo: 1200, rampTime: 0.05, duration: 0.08, peak: 0.3 }],
  // Being @-mentioned: two rising notes a fourth apart, pitched clearly above
  // the plain chat pop so it's distinguishable without being louder.
  'chat-mention': [
    { freq: 1046, duration: 0.07, peak: 0.32 },
    { freq: 1397, at: 0.08, duration: 0.1, peak: 0.32 },
  ],
  // Dual low-frequency descending sweeps.
  deafen: [
    { freq: 300, rampTo: 100, duration: 0.12, peak: 0.4 },
    { freq: 250, rampTo: 80, at: 0.05, duration: 0.15, peak: 0.4 },
  ],
  // Dual ascending sweeps.
  undeafen: [
    { freq: 150, rampTo: 450, duration: 0.12, peak: 0.4 },
    { freq: 200, rampTo: 600, at: 0.05, duration: 0.15, peak: 0.4 },
  ],
  // Subtle quick ascending tick — shorter and quieter than unmute.
  'transmit-open': [{ freq: 500, rampTo: 650, duration: 0.04, peak: 0.3 }],
  // Subtle quick descending tick — shorter and quieter than mute.
  'transmit-close': [{ freq: 650, rampTo: 500, duration: 0.04, peak: 0.3 }],
  // Very short low blip — distinct from mute's click, signals "that key did nothing".
  'ptt-blocked': [{ type: 'square', freq: 180, duration: 0.05, peak: 0.3 }],
  // Harsh descending two-tone buzzer (sawtooth) — kicked/banned from a room or Space.
  kicked: [
    { type: 'sawtooth', freq: 220, duration: 0.12, peak: 0.4 },
    { type: 'sawtooth', freq: 160, at: 0.13, duration: 0.22, peak: 0.4 },
  ],
  // Heavy descending thunk (triangle) — a room or the Space just got locked.
  locked: [{ type: 'triangle', freq: 300, rampTo: 140, duration: 0.14, peak: 0.4 }],
  // Its ascending mirror — unlocked.
  unlocked: [{ type: 'triangle', freq: 140, rampTo: 320, duration: 0.14, peak: 0.4 }],
  // Two quick key-turn ticks, then a rising fifth (G5-D6) — a pasted invite code unlocked chat.
  'chat-unlocked': [
    { type: 'triangle', freq: 1200, duration: 0.03, peak: 0.2 },
    { type: 'triangle', freq: 900, at: 0.05, duration: 0.03, peak: 0.2 },
    { freq: 783.99, at: 0.12, attack: 0.008, duration: 0.18, peak: 0.3 },
    { freq: 1174.66, at: 0.22, attack: 0.008, duration: 0.3, peak: 0.3 },
  ],
  // Ascending major-triad arpeggio (C5-E5-G5) — Space ownership transferred to you.
  ownership: [
    { freq: 523.25, duration: 0.12, peak: 0.35 },
    { freq: 659.25, at: 0.09, duration: 0.12, peak: 0.35 },
    { freq: 783.99, at: 0.18, duration: 0.22, peak: 0.4 },
  ],
  // Bright quick double-ding — someone took the camera stage spotlight.
  'spotlight-claim': [
    { freq: 700, duration: 0.06, peak: 0.35 },
    { freq: 1000, at: 0.05, duration: 0.12, peak: 0.35 },
  ],
  // Soft single descending tone — the camera stage spotlight was released/taken.
  'spotlight-lose': [{ freq: 500, rampTo: 300, duration: 0.12, peak: 0.3 }],
  // Two ascending square blips (distinct timbre from join) — a screen share started.
  'screen-share-start': [
    { type: 'square', freq: 350, duration: 0.05, peak: 0.22 },
    { type: 'square', freq: 500, at: 0.06, duration: 0.08, peak: 0.22 },
  ],
  // Its descending mirror — a screen share stopped.
  'screen-share-stop': [
    { type: 'square', freq: 500, duration: 0.05, peak: 0.22 },
    { type: 'square', freq: 350, at: 0.06, duration: 0.08, peak: 0.22 },
  ],
  // Cheerful quick ascending triad — a file transfer finished.
  'transfer-done': [
    { freq: 600, duration: 0.06, peak: 0.3 },
    { freq: 800, at: 0.06, duration: 0.06, peak: 0.3 },
    { freq: 1000, at: 0.12, duration: 0.14, peak: 0.32 },
  ],
  // Low descending triangle — a file transfer failed.
  'transfer-failed': [{ type: 'triangle', freq: 300, rampTo: 150, duration: 0.18, peak: 0.35 }],
  // Two soft descending notes: someone started downloading from your shared folder.
  'shared-folder-download': [
    { freq: 880, duration: 0.07, peak: 0.25 },
    { freq: 660, at: 0.08, duration: 0.12, peak: 0.25 },
  ],
  // Two quick wobbling triangle tones — a peer link is degrading.
  'connection-warn': [
    { type: 'triangle', freq: 400, duration: 0.08, peak: 0.3 },
    { type: 'triangle', freq: 320, at: 0.1, duration: 0.1, peak: 0.3 },
  ],
  // Harsh descending sawtooth sweep — a peer link failed.
  'connection-lost': [{ type: 'sawtooth', freq: 280, rampTo: 90, duration: 0.3, peak: 0.4 }],
  // Dual ascending sweeps — a peer link recovered.
  'connection-restored': [
    { freq: 300, rampTo: 550, duration: 0.1, peak: 0.35 },
    { freq: 400, rampTo: 700, at: 0.08, duration: 0.14, peak: 0.35 },
  ],
};

/**
 * Which cues each customizable Settings → Sound effects toggle-group row
 * covers — one local custom sound file (see lib/customSfxPlayer.ts) can
 * replace every cue in its group at once. Must cover every SfxType exactly
 * once (checked in sfx.test.ts) so a future cue addition can't silently fall
 * outside all slots.
 */
export const SFX_SLOTS: Record<CustomSfxSlot, SfxType[]> = {
  join: ['join'],
  leave: ['leave'],
  spaceJoin: ['space-join'],
  spaceLeave: ['space-leave'],
  mute: ['mute', 'unmute', 'ptt-blocked'],
  muteOther: ['mute-other'],
  transmit: ['transmit-open', 'transmit-close'],
  // A mention shares the chat slot deliberately: it's the same event class, so
  // a user's custom chat sound covers both and there's no 13th slot to add to
  // CUSTOM_SFX_SLOTS (and no new Settings row for it).
  chat: ['chat', 'chat-mention'],
  deafen: ['deafen', 'undeafen'],
  moderation: ['kicked', 'locked', 'unlocked', 'chat-unlocked', 'ownership'],
  spotlight: ['spotlight-claim', 'spotlight-lose'],
  screenShare: ['screen-share-start', 'screen-share-stop'],
  transfer: ['transfer-done', 'transfer-failed'],
  sharedFolder: ['shared-folder-download'],
  connection: ['connection-warn', 'connection-lost', 'connection-restored'],
};

/** The inverse of SFX_SLOTS, derived once so the two can never drift apart. */
export const CUE_TO_SLOT: Record<SfxType, CustomSfxSlot> = Object.fromEntries(
  Object.entries(SFX_SLOTS).flatMap(([slot, cues]) => cues.map((cue) => [cue, slot])),
) as Record<SfxType, CustomSfxSlot>;

/**
 * The Settings toggle governing each slot. `join` keeps the historic key name
 * from when one toggle covered both directions.
 */
export const SLOT_TO_SETTING = {
  join: 'sfxJoinLeaveEnabled',
  leave: 'sfxLeaveEnabled',
  spaceJoin: 'sfxSpaceJoinEnabled',
  spaceLeave: 'sfxSpaceLeaveEnabled',
  mute: 'sfxMuteEnabled',
  muteOther: 'sfxMuteOtherEnabled',
  transmit: 'sfxTransmitEnabled',
  chat: 'sfxChatEnabled',
  deafen: 'sfxDeafenEnabled',
  moderation: 'sfxModerationEnabled',
  spotlight: 'sfxSpotlightEnabled',
  screenShare: 'sfxScreenShareEnabled',
  transfer: 'sfxTransferEnabled',
  sharedFolder: 'sfxSharedFolderEnabled',
  connection: 'sfxConnectionEnabled',
} as const satisfies Record<CustomSfxSlot, keyof PersistedSettings>;

export type CueSettingKey = (typeof SLOT_TO_SETTING)[CustomSfxSlot];

export const SETTING_TO_SLOT = Object.fromEntries(
  Object.entries(SLOT_TO_SETTING).map(([slot, key]) => [key, slot]),
) as Record<CueSettingKey, CustomSfxSlot>;

/**
 * Slots Do Not Disturb silences: the ones other people cause. The rest stay
 * audible on purpose — `mute`/`deafen`/`transmit`/`muteOther` are feedback for
 * the user's OWN press (docked with no meter and no stream, the mute cue is the
 * only sign it registered), and `moderation`/`connection` are rare and
 * consequential enough that going quiet about them would be a bug, not courtesy.
 */
const DND_SILENCED_SLOTS = new Set<CustomSfxSlot>([
  'join',
  'leave',
  'chat',
  'spotlight',
  'screenShare',
  'transfer',
  'sharedFolder',
]);

/**
 * Decoded custom-sound buffers, keyed by slot — populated by
 * lib/customSfx.ts (which owns the IPC read + decode). At most one
 * entry per slot by construction, so no LRU eviction is needed. A slot with no
 * entry (never set, reset, or still decoding) transparently falls back to
 * the synthesized RECIPES tone below — a cue always plays.
 */
const customBuffers = new Map<CustomSfxSlot, AudioBuffer>();

export function setCustomSfxBuffer(slot: CustomSfxSlot, buffer: AudioBuffer | null): void {
  if (buffer) customBuffers.set(slot, buffer);
  else customBuffers.delete(slot);
}

function playBuffer(ctx: AudioContext, buffer: AudioBuffer, volume: number): void {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(Math.max(0, volume), ctx.currentTime);
  src.connect(gainNode);
  gainNode.connect(getMasterBus() ?? ctx.destination);
  src.start();
}

function playTone(ctx: AudioContext, out: AudioNode, now: number, tone: Tone): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = now + (tone.at ?? 0);

  osc.type = tone.type ?? 'sine';
  osc.frequency.setValueAtTime(tone.freq, start);
  if (tone.rampTo != null) {
    osc.frequency.exponentialRampToValueAtTime(tone.rampTo, start + (tone.rampTime ?? tone.duration));
  }

  // Delayed tones hold silence until their start so nothing leaks early.
  if (tone.at) gain.gain.setValueAtTime(0, now);
  const attack = tone.attack ?? 0;
  if (attack > 0) {
    // Ramp up first, then decay from the peak — exponentialRamp can't start
    // from 0, so the linear fade-in has to land on the peak before the decay.
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(tone.peak, start + attack);
  } else {
    gain.gain.setValueAtTime(tone.peak, start);
  }
  gain.gain.exponentialRampToValueAtTime(0.001, start + tone.duration);

  osc.connect(gain);
  gain.connect(out);
  osc.start(start);
  osc.stop(start + tone.duration);
}

/**
 * Play a cue if the user wants it: resolves the master toggle, the cue's own
 * group toggle and the volume here rather than at the call site. `playSfx`
 * below stays the unconditional primitive, for auditioning a sound whose
 * group toggle is currently off.
 *
 * Returns whether it actually played, which the presence cue needs: its
 * anti-overlap window must be consumed by a cue that was heard, never by one
 * the user has switched off.
 */
export function playCue(type: SfxType): boolean {
  const slot = CUE_TO_SLOT[type];
  if (!readSetting('sfxEnabled')) return false;
  if (!readSetting(SLOT_TO_SETTING[slot])) return false;
  if (DND_SILENCED_SLOTS.has(slot) && readSetting('status') === 'dnd') return false;
  playSfx(type, readSetting('sfxVolume'));
  return true;
}

export function playSfx(type: SfxType, volume: number): void {
  const ctx = getSharedAudioContext();
  if (!ctx) return;

  const customBuffer = customBuffers.get(CUE_TO_SLOT[type]);
  if (customBuffer) {
    playBuffer(ctx, customBuffer, volume);
    return;
  }

  const now = ctx.currentTime;

  // Cue-level volume node (the user's SFX volume), into the master bus limiter.
  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(volume, now);
  gainNode.connect(getMasterBus() ?? ctx.destination);

  for (const tone of RECIPES[type]) playTone(ctx, gainNode, now, tone);
}
