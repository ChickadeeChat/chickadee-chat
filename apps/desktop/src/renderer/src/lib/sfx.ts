import type { CustomSfxSlot, PersistedSettings } from '@chickadee/shared';
import { getSharedAudioContext, getMasterBus } from './audioContext';
import { readSetting } from './settings';
import { CUE_SETS, VARY_CENTS, crushCurve, expandLayers, pulseCoefficients, type CueSet, type Layer } from './sfxRecipes';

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
  | 'space-leave'
  | 'watch-start'
  | 'watch-stop'
  | 'file-offer'
  | 'camera-on'
  | 'camera-off'
  | 'peer-camera-on'
  | 'peer-camera-off';

/**
 * Which cues each customizable Settings → Sound effects toggle-group row
 * covers: one local custom sound file (see lib/customSfxPlayer.ts) can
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
  chat: ['chat'],
  mention: ['chat-mention'],
  deafen: ['deafen', 'undeafen'],
  moderation: ['kicked', 'locked', 'unlocked', 'chat-unlocked', 'ownership'],
  spotlight: ['spotlight-claim', 'spotlight-lose'],
  screenShare: ['screen-share-start', 'screen-share-stop'],
  transfer: ['file-offer', 'transfer-done', 'transfer-failed'],
  sharedFolder: ['shared-folder-download'],
  watch: ['watch-start', 'watch-stop'],
  camera: ['camera-on', 'camera-off'],
  peerCamera: ['peer-camera-on', 'peer-camera-off'],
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
  mention: 'sfxMentionEnabled',
  deafen: 'sfxDeafenEnabled',
  moderation: 'sfxModerationEnabled',
  spotlight: 'sfxSpotlightEnabled',
  screenShare: 'sfxScreenShareEnabled',
  transfer: 'sfxTransferEnabled',
  sharedFolder: 'sfxSharedFolderEnabled',
  watch: 'sfxWatchEnabled',
  camera: 'sfxCameraEnabled',
  peerCamera: 'sfxPeerCameraEnabled',
  connection: 'sfxConnectionEnabled',
} as const satisfies Record<CustomSfxSlot, keyof PersistedSettings>;

export type CueSettingKey = (typeof SLOT_TO_SETTING)[CustomSfxSlot];

export const SETTING_TO_SLOT = Object.fromEntries(
  Object.entries(SLOT_TO_SETTING).map(([slot, key]) => [key, slot]),
) as Record<CueSettingKey, CustomSfxSlot>;

/**
 * Slots Do Not Disturb silences: the ones other people cause. The rest stay
 * audible on purpose: `mute`/`deafen`/`transmit`/`muteOther`/`watch`/`camera` are feedback for
 * the user's OWN press (docked with no meter and no stream, the mute cue is the
 * only sign it registered), and `moderation`/`connection` are rare and
 * consequential enough that going quiet about them would be a bug, not courtesy.
 */
const DND_SILENCED_SLOTS = new Set<CustomSfxSlot>([
  'join',
  'leave',
  'chat',
  'mention',
  'spotlight',
  'screenShare',
  'transfer',
  'sharedFolder',
  'peerCamera',
]);

/**
 * Decoded custom-sound buffers, keyed by slot: populated by
 * lib/customSfx.ts (which owns the IPC read + decode). At most one
 * entry per slot by construction, so no LRU eviction is needed. A slot with no
 * entry (never set, reset, or still decoding) transparently falls back to
 * the synthesized cue (sfxRecipes.ts): a cue always plays.
 */
const customBuffers = new Map<CustomSfxSlot, AudioBuffer>();

export function setCustomSfxBuffer(slot: CustomSfxSlot, buffer: AudioBuffer | null): void {
  if (buffer) customBuffers.set(slot, buffer);
  else customBuffers.delete(slot);
}

function playBuffer(ctx: AudioContext, buffer: AudioBuffer, volume: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(Math.max(0, volume), ctx.currentTime);
  src.connect(gainNode);
  gainNode.connect(getMasterBus() ?? ctx.destination);
  src.start();
  return src;
}

const pulses = new Map<number, PeriodicWave>();
function pulseWave(ctx: AudioContext, duty: number): PeriodicWave {
  let w = pulses.get(duty);
  if (!w) {
    const [re, im] = pulseCoefficients(duty);
    w = ctx.createPeriodicWave(re, im);
    pulses.set(duty, w);
  }
  return w;
}

let noise: AudioBuffer | null = null;
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}

interface WetBus {
  set: CueSet;
  reverbIn: AudioNode;
  echoIn: AudioNode;
  wetOut: GainNode;
}
let bus: WetBus | null = null;

function wetBus(ctx: AudioContext, set: CueSet): WetBus {
  if (bus?.set === set) return bus;
  if (bus && wetConnected) {
    clearTimeout(wetTimer);
    bus.wetOut.disconnect();
    wetConnected = false;
    wetUntil = 0;
  }
  const { reverbSize, reverbDamp, echoTime, echoFeedback, echoToVerb } = set;
  const wetOut = ctx.createGain();

  const reverbIn = ctx.createGain();
  reverbIn.channelCount = 2;
  reverbIn.channelCountMode = 'explicit';
  reverbIn.channelInterpretation = 'speakers';
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = reverbDamp;
  const predelay = 0.012;
  const len = Math.ceil(reverbSize * ctx.sampleRate);
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = impulse.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate - predelay;
      d[i] = t < 0 ? 0 : (Math.random() * 2 - 1) * Math.exp((-6.9 * t) / reverbSize);
    }
  }
  const conv = ctx.createConvolver();
  conv.buffer = impulse;
  reverbIn.connect(damp);
  damp.connect(conv);
  conv.connect(wetOut);

  const echoIn = ctx.createGain();
  const echoLp = ctx.createBiquadFilter();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = 3500;
  const delayL = ctx.createDelay(1);
  const delayR = ctx.createDelay(1);
  delayL.delayTime.value = echoTime;
  delayR.delayTime.value = echoTime;
  const fbL = ctx.createGain();
  const fbR = ctx.createGain();
  fbL.gain.value = echoFeedback;
  fbR.gain.value = echoFeedback;
  const merger = ctx.createChannelMerger(2);
  echoIn.connect(echoLp);
  echoLp.connect(delayL);
  delayL.connect(merger, 0, 0);
  delayL.connect(fbL);
  fbL.connect(delayR);
  delayR.connect(merger, 0, 1);
  delayR.connect(fbR);
  fbR.connect(delayL);
  merger.connect(wetOut);
  const toVerb = ctx.createGain();
  toVerb.gain.value = echoToVerb;
  merger.connect(toVerb);
  toVerb.connect(reverbIn);

  bus = { set, reverbIn, echoIn, wetOut };
  return bus;
}

let wetUntil = 0; // ctx time
let wetConnected = false;
let wetTimer: ReturnType<typeof setTimeout> | undefined;

function keepWet(ctx: AudioContext, master: AudioNode, until: number): void {
  if (!bus) return;
  const { wetOut } = bus;
  if (until > wetUntil) wetUntil = until;
  // A connected convolver and feedback delay loop are processed every render quantum; detached from the master bus between cues they cost nothing.
  if (!wetConnected) {
    wetOut.connect(master);
    wetConnected = true;
  }
  clearTimeout(wetTimer);
  wetTimer = setTimeout(() => {
    wetOut.disconnect(master);
    wetConnected = false;
  }, (wetUntil - ctx.currentTime) * 1000 + 100);
}

function playVoice(ctx: AudioContext, out: AudioNode, now: number, v: Layer, ratio: number): void {
  const s = now + (v.at ?? 0);
  const end = s + v.dur;
  const atk = v.attack ?? 0;
  const hold = v.hold ?? 0;

  const env = ctx.createGain();
  const g = env.gain;
  if (v.at) g.setValueAtTime(0, now);
  if (atk > 0) {
    g.setValueAtTime(0, s);
    g.linearRampToValueAtTime(v.peak, s + atk);
  } else g.setValueAtTime(v.peak, s);
  if (hold > 0) g.setValueAtTime(v.peak, Math.min(s + atk + hold, end - 0.002));
  g.exponentialRampToValueAtTime(0.0005, end);

  let src: AudioScheduledSourceNode;
  if (v.wave === 'noise') {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    n.loop = true;
    src = n;
  } else {
    const osc = ctx.createOscillator();
    if (v.wave === 'pulse') osc.setPeriodicWave(pulseWave(ctx, v.duty ?? 0.25));
    else osc.type = v.wave ?? 'sine';
    const f = v.freq! * ratio;
    if (v.scoop) {
      osc.frequency.setValueAtTime(f * 2 ** (-v.scoop / 1200), s);
      osc.frequency.exponentialRampToValueAtTime(f, s + 0.035);
    } else osc.frequency.setValueAtTime(f, s);
    if (v.to) osc.frequency.exponentialRampToValueAtTime(v.to * ratio, s + (v.glide || v.dur));
    if (v.vib) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = v.vib[0];
      const depth = ctx.createGain();
      depth.gain.value = f * (2 ** (v.vib[1] / 1200) - 1);
      lfo.connect(depth);
      depth.connect(osc.frequency);
      lfo.start(s);
      lfo.stop(end);
    }
    src = osc;
  }

  let node: AudioNode = src;
  const sweep = (type: BiquadFilterType, from: number, to: number | undefined, q?: number) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    if (q != null) f.Q.value = q;
    f.frequency.setValueAtTime(from, s);
    if (to) f.frequency.exponentialRampToValueAtTime(to, end);
    node.connect(f);
    node = f;
  };
  if (v.lp) sweep('lowpass', v.lp[0], v.lp[1]);
  if (v.bp) sweep('bandpass', v.bp[0], v.bp[1], v.bp[2]);
  node.connect(env);
  node = env;
  if (v.crush) {
    const sh = ctx.createWaveShaper();
    sh.curve = crushCurve(v.crush);
    node.connect(sh);
    node = sh;
  }
  if (v.pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = v.pan;
    node.connect(p);
    node = p;
  }
  node.connect(out);

  src.start(s);
  src.stop(end + 0.005);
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

/** Returns the source of a custom sound so a preview can stop it; a synthesized cue returns null. */
export function playSfx(type: SfxType, volume: number): AudioBufferSourceNode | null {
  const ctx = getSharedAudioContext();
  if (!ctx) return null;

  const customBuffer = customBuffers.get(CUE_TO_SLOT[type]);
  if (customBuffer) return playBuffer(ctx, customBuffer, volume);

  const set = CUE_SETS[readSetting('sfxSet')];
  const r = set.recipes[type];
  const now = ctx.currentTime;
  const master = getMasterBus() ?? ctx.destination;
  const ratio = r.vary ? 2 ** (((Math.random() * 2 - 1) * VARY_CENTS) / 1200) : 1;
  const jitter = r.vary ? 10 ** ((Math.random() * 2 - 1) / 20) : 1;

  const shelf = ctx.createBiquadFilter();
  shelf.type = 'highshelf';
  shelf.frequency.value = 3000;
  shelf.gain.value = set.brightDb;
  const cue = ctx.createGain();
  cue.gain.value = volume * r.gain * jitter;
  shelf.connect(cue);
  cue.connect(master);

  if (r.verb || r.echo) {
    const wet = wetBus(ctx, set);
    if (r.verb) {
      const send = ctx.createGain();
      send.gain.value = r.verb * set.reverbMix;
      cue.connect(send);
      send.connect(wet.reverbIn);
    }
    if (r.echo) {
      const send = ctx.createGain();
      send.gain.value = r.echo;
      cue.connect(send);
      send.connect(wet.echoIn);
    }
    const cueEnd = Math.max(...r.layers.map((l) => (l.at ?? 0) + l.dur));
    const echoTail = (set.echoTime * Math.log(0.001)) / Math.log(set.echoFeedback); // s until the echo repeats fall below -60 dB
    keepWet(ctx, master, now + cueEnd + echoTail + set.reverbSize);
  }

  for (const v of expandLayers(r.layers)) playVoice(ctx, shelf, now, v, ratio);
  return null;
}
