/**
 * The loudest absolute sample in each of `buckets` equal slices. Max rather than
 * RMS so a short transient still shows, which is exactly what someone placing a
 * cut is looking for. More buckets than samples repeats samples rather than
 * leaving gaps.
 */
export function computeWaveformPeaks(samples: Float32Array, buckets: number): Float32Array {
  const count = Math.max(0, Math.floor(buckets));
  const peaks = new Float32Array(count);
  if (samples.length === 0) return peaks;
  const size = samples.length / count;
  for (let b = 0; b < count; b += 1) {
    const from = Math.floor(b * size);
    const to = Math.min(samples.length, Math.max(from + 1, Math.floor((b + 1) * size)));
    let peak = 0;
    for (let i = from; i < to; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
    peaks[b] = peak;
  }
  return peaks;
}
