import { describe, expect, it } from 'vitest';
import { hiddenTileIds } from './roomTiles';

const hidden = (
  selfVideo: boolean,
  video: Record<string, boolean>,
  showOwnTile = true,
  showNonVideoTiles = true,
): string[] =>
  [...hiddenTileIds({
    selfVideo,
    peers: Object.entries(video).map(([id, v]) => ({ id, video: v })),
    showOwnTile,
    showNonVideoTiles,
  })].sort();

describe('hiddenTileIds', () => {
  it('hides nothing with both switches on', () => {
    expect(hidden(false, { a: true, b: false })).toEqual([]);
  });

  it('hides every tile without video, ours included, while one has video', () => {
    expect(hidden(false, { a: true, b: false, c: false }, true, false)).toEqual(['b', 'c', 'self']);
  });

  it('keeps our tile when it is the one with video', () => {
    expect(hidden(true, { a: false }, true, false)).toEqual(['a']);
  });

  it('hides nobody for lack of video when nobody has video', () => {
    expect(hidden(false, { a: false, b: false }, true, false)).toEqual([]);
  });

  it('hides our own tile while someone else is shown', () => {
    expect(hidden(true, { a: false }, false)).toEqual(['self']);
  });

  it('keeps our own tile when we are alone', () => {
    expect(hidden(true, {}, false)).toEqual([]);
  });

  it('keeps our own tile when the video switch already hid everyone else', () => {
    expect(hidden(true, { a: false, b: false }, false, false)).toEqual(['a', 'b']);
  });

  it('hides our own tile beside a peer with video, with both switches off', () => {
    expect(hidden(false, { a: true, b: false }, false, false)).toEqual(['b', 'self']);
  });
});
