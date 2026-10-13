import { beforeEach, describe, expect, it } from 'vitest';
import { noteRecentClip, recentClipRefs, resetRecentClips } from './soundboardRecents';

beforeEach(resetRecentClips);

describe('soundboardRecents', () => {
  it('lists the latest first and moves a repeat to the front', () => {
    noteRecentClip('a');
    noteRecentClip('b');
    noteRecentClip('a');
    expect(recentClipRefs()).toEqual(['a', 'b']);
  });

  it('keeps the 25 most recent', () => {
    for (let i = 0; i < 30; i++) noteRecentClip(`c${i}`);
    expect(recentClipRefs()).toHaveLength(25);
    expect(recentClipRefs()[0]).toBe('c29');
    expect(recentClipRefs()[24]).toBe('c5');
  });
});
