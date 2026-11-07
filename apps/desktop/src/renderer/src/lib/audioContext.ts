import { onSettingChange, readSetting } from './settings';

let _ctx: AudioContext | null = null;
let _masterBus: GainNode | null = null;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!_ctx) {
      // 48 kHz: RNNoise's only rate and WebRTC's; 480-sample blocks: one RNNoise frame, 10 ms like WebRTC and WASAPI.
      _ctx = new (window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)({
        sampleRate: 48000,
        renderSizeHint: 480,
      });
      // Honor an output device chosen before the context existed.
      applySink();
    }
    if (_ctx.state === 'suspended') void _ctx.resume();
    return _ctx;
  } catch (e) {
    console.error('Failed to create AudioContext:', e);
    return null;
  }
}

// The output device is a single global property of the one context, followed
// from the setting here and applied again when the context is created.
function applySink(): void {
  const ctx = _ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
  if (ctx?.setSinkId) void ctx.setSinkId(readSetting('outputDeviceId')).catch(() => {});
}

/**
 * The output-volume gain that ALL locally-played audio connects to instead of
 * `ctx.destination`, feeding a brick-wall limiter so the summed signal can't
 * clip with boosted voices and several talkers. The limiter is transparent
 * until peaks approach -1 dBFS.
 *
 * New speaker-output nodes must connect HERE, never to `ctx.destination`.
 */
export function getMasterBus(): AudioNode | null {
  const ctx = getSharedAudioContext();
  if (!ctx) return null;
  if (!_masterBus) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1; // catch peaks just below 0 dBFS
    limiter.knee.value = 0; // hard knee
    limiter.ratio.value = 20; // max ratio → limiting
    limiter.attack.value = 0.003; // fast
    limiter.release.value = 0.1;
    limiter.connect(ctx.destination);
    _masterBus = ctx.createGain();
    _masterBus.gain.value = readSetting('outputVolume');
    _masterBus.connect(limiter);
  }
  return _masterBus;
}

/** One `[audio]` line of the session's output glitches for a problem report; nothing if no audio ever played. */
export function logPlaybackStats(): void {
  const s = _ctx?.playbackStats;
  if (!_ctx || !s) return;
  const ms = (sec: number): number => Math.round(sec * 1000);
  console.info(
    `[audio] ${_ctx.state}: ${s.underrunEvents} underruns (${ms(s.underrunDuration)} ms) in ${Math.round(s.totalDuration / 60)} min, latency avg ${ms(s.averageLatency)} ms, max ${ms(s.maximumLatency)} ms`,
  );
}

onSettingChange('outputDeviceId', applySink);
onSettingChange('outputVolume', (volume) => {
  if (_masterBus) _masterBus.gain.value = volume;
});
