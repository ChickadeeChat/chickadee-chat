import { defaultSettings, type SoundboardTrimRange } from '@chickadee/shared';
import { useSetting } from '../hooks/useSetting';
import { getMasterBus, getSharedAudioContext } from './audioContext';
import { onSettingChange, readSetting, writeSetting, writeSettings } from './settings';
import { playCue } from './sfx';
import { getPresetUrl } from './soundboardAssets';
import { clipRef, type SoundboardClipSource } from './soundboardRefs';

// Re-exported so the ~6 existing importers of this type don't have to churn;
// soundboardRefs.ts is the definition site, since ref formatting lives there.
export type { SoundboardClipSource };

/** Decoded-clip cache, keyed by `clipRef()` (a preset id and a custom hash could theoretically collide otherwise). */
const decodedCache = new Map<string, AudioBuffer>();
/**
 * Cap on retained decoded clips: the single largest thing the soundboard
 * costs at runtime. A decoded AudioBuffer is `channels * samples * 4` bytes of
 * Float32, so a clip at the 10s ceiling is ~1.8MB mono (stereo, as clips
 * ingested before the mono switch are, is double that). At 12 that's ~22MB
 * resident worst case, or ~44MB if every one of them is a legacy stereo clip.
 * Users cycle through a handful of favourites, so a deeper cache bought very
 * little beyond the first few plays.
 */
const DECODED_CACHE_CAP = 12;

/**
 * The live node per triggered clip, so a retrigger can restart it; a preview
 * is never in it, so it cannot cut the same clip sounding for the room.
 * Self-clearing via `onended`, which is why `clearDecodedCache` still has
 * nothing to do here: a clip already sounding finishes (or is stopped) on its
 * own either way.
 */
const playing = new Map<string, { src: AudioBufferSourceNode; tag?: string }>();
/** Triggered clips decoding or sounding, previews excluded: what the voice cap counts. */
let voices = 0;
let activePreview: { src: AudioBufferSourceNode; clipId: string } | null = null;
const previewListeners = new Set<() => void>();
// Bumped on every stop, so a preview whose decode resolves after a newer click
// (or after the manager unmounts) is discarded instead of starting late.
let previewSeq = 0;
// previewSeq's twin for triggered clips: bumped by stopClips, so one still decoding never starts.
let stops = 0;
// Shared rather than per clip, so the volume and mute reach clips already sounding.
let volumeBus: GainNode | null = null;
let muteBus: GainNode | null = null;

/** Clips → mute → volume → master bus. A preview joins at the volume, so muting the board never silences Settings. */
function soundboardBus(ctx: AudioContext, preview: boolean): AudioNode {
  if (!volumeBus || !muteBus) {
    volumeBus = ctx.createGain();
    volumeBus.gain.value = Math.max(0, readSetting('soundboardVolume'));
    volumeBus.connect(getMasterBus() ?? ctx.destination);
    muteBus = ctx.createGain();
    muteBus.gain.value = readSetting('soundboardMuted') ? 0 : 1;
    muteBus.connect(volumeBus);
  }
  return preview ? volumeBus : muteBus;
}

onSettingChange('soundboardVolume', (volume) => {
  // Import checks only the type, and a negative gain would play phase-inverted rather than silent.
  if (volumeBus) volumeBus.gain.value = Math.max(0, volume);
});

onSettingChange('soundboardMuted', (muted) => {
  if (muteBus) muteBus.gain.value = muted ? 0 : 1;
});

/** Silent by either gain: muted, or the volume at 0. */
export function useSoundboardSilenced(): boolean {
  const [muted] = useSetting('soundboardMuted');
  const [volume] = useSetting('soundboardVolume');
  return muted || volume === 0;
}

/** The mute button and key. At volume 0 unmuting means sound again, so it restores the default volume too. */
export function toggleLocalSoundboardMute(): void {
  if (readSetting('soundboardVolume') === 0) writeSettings({ soundboardVolume: defaultSettings().soundboardVolume, soundboardMuted: false });
  else writeSetting('soundboardMuted', !readSetting('soundboardMuted'));
  playCue('mute-other');
}

function setActivePreview(next: typeof activePreview): void {
  activePreview = next;
  previewListeners.forEach((listener) => listener());
}

export function activeVoices(): number {
  return voices;
}

export function subscribeClipPreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => previewListeners.delete(listener);
}

export function previewingClipId(): string | null {
  return activePreview?.clipId ?? null;
}

/** Silences the triggered clips `match` names by `clipRef` and by the tag their press carried (every one when omitted), sounding or still decoding. A preview plays on. */
export function stopClips(match: (ref: string, tag: string | undefined) => boolean = () => true): void {
  // Any stop drops every clip still decoding, matched or not: a decode lasts milliseconds, not worth tracking per press.
  stops += 1;
  for (const [ref, { src, tag }] of playing) if (match(ref, tag)) src.stop();
}

export function stopClipPreview(): void {
  previewSeq += 1;
  if (!activePreview) return;
  activePreview.src.stop();
  setActivePreview(null);
}

/**
 * Pure LRU trim: `Map` iterates in insertion order, so the oldest (least-
 * recently-touched, since callers re-insert on access) entries are simply the
 * first ones: drop from the front until `cache.size` is back at `cap`.
 */
export function evictOldest(cache: Map<string, AudioBuffer>, cap: number): void {
  while (cache.size > cap) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/**
 * Drop every retained decoded clip. Called when the soundboard is switched off
 * (the cache is module-level, so it would otherwise hold megabytes for a
 * disabled feature until the app closed) and after the synced cache is cleared
 * from Settings, where retaining buffers for bytes that no longer exist on disk
 * would make "cleared" clips keep playing.
 *
 * This does NOT stop clips already playing: an `AudioBufferSourceNode` holds
 * its own reference to the buffer and finishes normally. It only releases the
 * cache's retention, so anything played again is re-read and re-decoded.
 */
export function clearDecodedCache(): void {
  decodedCache.clear();
}

async function loadClipBytes(clipId: string, source: SoundboardClipSource): Promise<ArrayBuffer | null> {
  if (source === 'preset') {
    const url = getPresetUrl(clipId);
    if (!url) return null;
    const res = await fetch(url);
    return res.ok ? await res.arrayBuffer() : null;
  }
  if (!window.chickadee) return null;
  const bytes = await window.chickadee.soundboard.cache.read(clipId);
  if (!bytes) return null;
  // Slice to the view's exact window: decodeAudioData wants just the clip's
  // own bytes, not whatever the underlying transport buffer happens to hold.
  // IPC-delivered bytes are always backed by a real ArrayBuffer (never SharedArrayBuffer).
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function getDecodedClip(
  ctx: AudioContext,
  clipId: string,
  source: SoundboardClipSource,
): Promise<AudioBuffer | null> {
  const cacheKey = clipRef(source, clipId);
  const cached = decodedCache.get(cacheKey);
  if (cached) {
    // Touch: re-insert so this key reads as most-recently-used for evictOldest.
    decodedCache.delete(cacheKey);
    decodedCache.set(cacheKey, cached);
    return cached;
  }
  const bytes = await loadClipBytes(clipId, source);
  if (!bytes) return null;
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(bytes);
  } catch {
    return null;
  }
  decodedCache.set(cacheKey, buffer);
  evictOldest(decodedCache, DECODED_CACHE_CAP);
  return buffer;
}

/** Through the same cache playback uses, so drawing a clip and previewing it cost one decode. */
export async function decodeClip(clipId: string, source: SoundboardClipSource): Promise<AudioBuffer | null> {
  const ctx = getSharedAudioContext();
  if (!ctx) return null;
  try {
    return await getDecodedClip(ctx, clipId, source);
  } catch {
    return null;
  }
}

export type PlayOutcome = 'started' | 'missing' | 'stopped' | 'failed';

/** Part of a clip, with a fade in ms on each edge (0 leaves that edge alone), for auditioning a trim before it is cut. */
export interface ClipSlice extends SoundboardTrimRange {
  fadeInMs: number;
  fadeOutMs: number;
}

/**
 * Play a soundboard clip locally: decode (cached after the first play) and
 * route through a per-trigger gain node and the soundboard's shared volume and
 * mute (`soundboardBus`) into the shared master bus: the
 * same limiter every peer voice and SFX already connects to, so this mixes
 * cleanly with live voice without any new mixing logic. Never touches the
 * mic-capture graph, so it can't be sent as outbound voice.
 *
 * A triggered (non-preview) clip holds one of `activeVoices()` from this call
 * until it ends, or releases it at once if it never starts (no context, no
 * decodable bytes, or a THROWN failure).
 *
 * Resolves with how the play ended: 'started'; 'stopped' (a stop, or a newer
 * preview, landed while it decoded); 'failed' (no context, or a thrown fetch);
 * or 'missing' (no bytes, or an undecodable clip). 'missing' is the one a
 * caller can still act on: a custom clip this device has not synced yet (see
 * useSoundboardPlayback's held presses). `tag` labels the voice for
 * `stopClips` (a peer press passes the sender's userId).
 *
 * The throw case is why the whole body is wrapped: `getDecodedClip` returns
 * null for a failed decode but still propagates a rejection from the bytes
 * fetch beneath it (a preset's `fetch`, or the cache-read IPC). A voice held
 * by each of six such rejections would wedge MAX_CONCURRENT_SOUNDBOARD_VOICES
 * shut until the app is reloaded.
 */
export async function playClip(
  clipId: string,
  source: SoundboardClipSource,
  preview = false,
  slice?: ClipSlice,
  tag?: string,
): Promise<PlayOutcome> {
  if (preview) stopClipPreview();
  const seq = preview ? previewSeq : stops;
  // From the call, not the start: a clip still decoding already holds its voice.
  if (!preview) voices += 1;
  const release = (): void => {
    if (!preview) voices -= 1;
  };
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) {
      release();
      return 'failed';
    }
    const buffer = await getDecodedClip(ctx, clipId, source);
    if (seq !== (preview ? previewSeq : stops)) {
      release();
      return 'stopped';
    }
    if (!buffer) {
      release();
      return 'missing';
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(slice?.fadeInMs ? 0 : 1, now);
    // The same edge fades the clip cut applies, so a preview clicks exactly where the saved clip would.
    if (slice?.fadeInMs) gain.gain.linearRampToValueAtTime(1, now + slice.fadeInMs / 1000);
    if (slice?.fadeOutMs) {
      const end = now + (slice.endMs - slice.startMs) / 1000;
      gain.gain.setValueAtTime(1, end - slice.fadeOutMs / 1000);
      gain.gain.linearRampToValueAtTime(0, end);
    }
    src.connect(gain);
    gain.connect(soundboardBus(ctx, preview));
    const cacheKey = clipRef(source, clipId);
    src.onended = () => {
      if (activePreview?.src === src) setActivePreview(null);
      // Only if it is still OURS: a restart registers its replacement before
      // this fires, and deleting blindly would drop the live node's entry.
      if (playing.get(cacheKey)?.src === src) playing.delete(cacheKey);
      release();
    };
    // Retrigger restarts rather than layering. Stacking four copies of one
    // buffer phases against itself, and it spends the concurrency cap on a
    // sound already playing. `stop()` fires the old node's `onended`, which
    // releases its voice.
    if (!preview) playing.get(cacheKey)?.src.stop();
    // `start()` before `set`, never after: a node registered and then failing to
    // start would leave an unstarted node in the map, and `stop()` on one of
    // those throws, which the next press of this clip would swallow, breaking
    // it for the session.
    if (slice) src.start(0, slice.startMs / 1000, (slice.endMs - slice.startMs) / 1000);
    else src.start();
    if (preview) setActivePreview({ src, clipId });
    else playing.set(cacheKey, { src, tag });
    return 'started';
  } catch {
    release();
    return 'failed';
  }
}
