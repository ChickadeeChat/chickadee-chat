import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS, defaultSettings } from './settings';

describe('defaultSettings', () => {
  it('initializes default quickReactions with the curated 24-emoji list', () => {
    const settings = defaultSettings();
    expect(settings.quickReactions).toHaveLength(24);
    expect(settings.quickReactions).toEqual(DEFAULT_QUICK_REACTIONS);
  });
});
