import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS, defaultSettings } from './settings';

describe('defaultSettings', () => {
  it('initializes default quickReactions with the curated 24-emoji list', () => {
    const settings = defaultSettings();
    expect(settings.quickReactions).toHaveLength(24);
    expect(settings.quickReactions).toEqual(DEFAULT_QUICK_REACTIONS);
  });

  it('hands out fresh lists and objects, so an edit reaches neither the next caller nor the table', () => {
    const first = defaultSettings();
    first.spaces.push({ id: 's', name: 'S', rooms: [] });
    first.peerVolumes.u1 = 1;
    first.quickReactions.pop();
    const second = defaultSettings();
    expect(second.spaces).toEqual([]);
    expect(second.peerVolumes).toEqual({});
    expect(second.quickReactions).toHaveLength(24);
  });
});
