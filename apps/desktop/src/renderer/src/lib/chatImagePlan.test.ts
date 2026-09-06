import { describe, expect, it } from 'vitest';
import { MAX_CHAT_IMAGE_BYTES } from '@chickadee/shared';
import { CHAT_IMAGE_TARGET_LONG_EDGE, boundedDimensions, planImageIngest } from './chatImagePlan';

const input = (over: Partial<Parameters<typeof planImageIngest>[0]> = {}): Parameters<typeof planImageIngest>[0] => ({
  mime: 'image/png',
  sizeBytes: 50_000,
  width: 800,
  height: 600,
  animated: false,
  ...over,
});

describe('boundedDimensions', () => {
  it('leaves an already-small image alone', () => {
    expect(boundedDimensions(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('never upscales, including at the exact limit', () => {
    expect(boundedDimensions(1600, 900, 1600)).toEqual({ width: 1600, height: 900 });
    expect(boundedDimensions(10, 10, 1600)).toEqual({ width: 10, height: 10 });
  });

  it('clamps the long edge and preserves aspect in both orientations', () => {
    expect(boundedDimensions(3200, 1800, 1600)).toEqual({ width: 1600, height: 900 });
    expect(boundedDimensions(1800, 3200, 1600)).toEqual({ width: 900, height: 1600 });
    expect(boundedDimensions(4000, 4000, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it('never rounds a dimension down to zero', () => {
    expect(boundedDimensions(10_000, 1, 100).height).toBe(1);
  });
});

describe('planImageIngest', () => {
  it('passes an animated GIF under the cap through, so the animation survives', () => {
    expect(planImageIngest(input({ mime: 'image/gif', animated: true, sizeBytes: 500_000 }))).toEqual({
      kind: 'passthrough',
    });
  });

  it('re-encodes an animated GIF OVER the cap rather than refusing it', () => {
    expect(planImageIngest(input({ mime: 'image/gif', animated: true, sizeBytes: MAX_CHAT_IMAGE_BYTES + 1 })))
      .toEqual({ kind: 'reencode', width: 800, height: 600 });
  });

  it('passes an animated GIF exactly at the cap', () => {
    expect(planImageIngest(input({ mime: 'image/gif', animated: true, sizeBytes: MAX_CHAT_IMAGE_BYTES })).kind)
      .toBe('passthrough');
  });

  it('re-encodes a STATIC gif — there is no animation to preserve', () => {
    expect(planImageIngest(input({ mime: 'image/gif', animated: false })).kind).toBe('reencode');
  });

  it('re-encodes an over-cap source, because the cap applies to the OUTPUT', () => {
    expect(planImageIngest(input({ sizeBytes: 40 * 1024 * 1024 })).kind).toBe('reencode');
  });

  it('downscales an oversized source as part of the re-encode plan', () => {
    expect(planImageIngest(input({ width: 4000, height: 3000 }))).toEqual({
      kind: 'reencode',
      width: CHAT_IMAGE_TARGET_LONG_EDGE,
      height: 1200,
    });
  });

  it('rejects non-images and undecodable dimensions', () => {
    expect(planImageIngest(input({ mime: 'application/pdf' }))).toEqual({ kind: 'reject', reason: 'not-an-image' });
    expect(planImageIngest(input({ mime: 'text/html' })).kind).toBe('reject');
    expect(planImageIngest(input({ width: 0 }))).toEqual({ kind: 'reject', reason: 'not-an-image' });
    expect(planImageIngest(input({ height: Number.NaN })).kind).toBe('reject');
  });
});
