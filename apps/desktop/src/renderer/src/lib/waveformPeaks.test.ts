import { describe, expect, it } from 'vitest';
import { computeWaveformPeaks } from './waveformPeaks';

const peaks = (samples: number[], buckets: number): number[] =>
  [...computeWaveformPeaks(new Float32Array(samples), buckets)].map((v) => Number(v.toFixed(2)));

describe('computeWaveformPeaks', () => {
  it('takes the loudest absolute sample in each slice', () => {
    expect(peaks([0.1, -0.9, 0.2, 0.3, -0.4, 0.5], 3)).toEqual([0.9, 0.3, 0.5]);
  });

  // A one-sample click must survive the downsampling, or a cut lands on it blind.
  it('keeps a lone transient that an average would flatten', () => {
    expect(peaks([0, 0, 0, 1, 0, 0, 0, 0], 2)).toEqual([1, 0]);
  });

  it('covers every sample when the length does not divide evenly', () => {
    expect(peaks([0.1, 0.2, 0.3, 0.4, 0.9], 2)).toEqual([0.2, 0.9]);
  });

  it('repeats samples rather than leaving gaps when stretched', () => {
    expect(peaks([0.5, -1], 4)).toEqual([0.5, 0.5, 1, 1]);
  });

  it('is empty-safe', () => {
    expect(peaks([], 4)).toEqual([0, 0, 0, 0]);
    expect(peaks([0.5], 0)).toEqual([]);
  });
});
