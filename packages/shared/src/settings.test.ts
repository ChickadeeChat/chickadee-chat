import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_REACTIONS, defaultSettings, migrateLegacySettings } from './settings';

/** What loadSettings() does before the migration runs. */
function merge(stored: Record<string, unknown>): ReturnType<typeof defaultSettings> {
  return { ...defaultSettings(), ...stored };
}

describe('migrateLegacySettings', () => {
  it('carries a legacy "join/leave sounds off" preference onto the departure cue', () => {
    // The whole reason this runs against the RAW file: the merged snapshot has
    // sfxLeaveEnabled: true (its default) either way, so the old preference is
    // only recoverable from which keys the file actually contained.
    const stored = { sfxJoinLeaveEnabled: false };
    expect(merge(stored).sfxLeaveEnabled).toBe(true);
    expect(migrateLegacySettings(stored, merge(stored)).sfxLeaveEnabled).toBe(false);
  });

  it('leaves the arrival toggle itself alone', () => {
    const stored = { sfxJoinLeaveEnabled: false };
    expect(migrateLegacySettings(stored, merge(stored)).sfxJoinLeaveEnabled).toBe(false);
  });

  it('does not override an explicitly persisted departure toggle', () => {
    const stored = { sfxJoinLeaveEnabled: false, sfxLeaveEnabled: true };
    expect(migrateLegacySettings(stored, merge(stored)).sfxLeaveEnabled).toBe(true);
  });

  it('respects an explicit false even though it matches "unset" in value', () => {
    const stored = { sfxJoinLeaveEnabled: true, sfxLeaveEnabled: false };
    expect(migrateLegacySettings(stored, merge(stored)).sfxLeaveEnabled).toBe(false);
  });

  it('leaves a fresh install on the schema defaults', () => {
    expect(migrateLegacySettings({}, merge({}))).toEqual(defaultSettings());
  });

  it('ignores a non-boolean legacy value rather than trusting the file', () => {
    const stored = { sfxJoinLeaveEnabled: 'nope' };
    expect(migrateLegacySettings(stored, merge(stored)).sfxLeaveEnabled).toBe(true);
  });

  // The 'max' voice tier is gone. Unlike the migrations around it this keys on a
  // VALUE, not on key presence: audioQuality is always written, it just cannot
  // hold 'max' any more, and left alone it would index an undefined bitrate.
  it("moves the retired 'max' voice tier onto high", () => {
    const stored = { audioQuality: 'max' };
    expect(migrateLegacySettings(stored, merge(stored)).audioQuality).toBe('high');
  });

  it('leaves a still-valid voice tier alone', () => {
    for (const tier of ['high', 'balanced', 'saver'] as const) {
      const stored = { audioQuality: tier };
      expect(migrateLegacySettings(stored, merge(stored)).audioQuality).toBe(tier);
    }
  });

  // The side panels were sized by a 1.0-2.0 scale of a 280px base before they
  // became plain fixed-width columns.
  it('carries a legacy panel width SCALE across to the pixel width', () => {
    const stored = { chatWidthScale: 1.5, soundboardWidthScale: 2 };
    const next = migrateLegacySettings(stored, merge(stored));
    expect(next.chatPanelWidth).toBe(420);
    expect(next.soundboardPanelWidth).toBe(560);
  });

  it('leaves a pixel width already on file alone', () => {
    const stored = { chatWidthScale: 1.5, chatPanelWidth: 333 };
    expect(migrateLegacySettings(stored, merge(stored)).chatPanelWidth).toBe(333);
  });

  it('leaves the default in place when there is no legacy scale', () => {
    expect(migrateLegacySettings({}, merge({})).chatPanelWidth).toBe(
      defaultSettings().chatPanelWidth,
    );
  });

  // Chat text was a 0.5-2.0 scale of a 13px base before the slider named pixels.
  it('carries a legacy chat font SCALE onto the nearest pixel detent', () => {
    // The migration base is 13 (what the old 1.0 rendered), NOT the 14 that new
    // installs now default to: moving the default must not resize anyone who
    // already had a size on file.
    expect(defaultSettings().chatFontSize).toBe(14);
    expect(migrateLegacySettings({ chatFontScale: 1 }, merge({ chatFontScale: 1 })).chatFontSize).toBe(13);
    expect(migrateLegacySettings({ chatFontScale: 1.5 }, merge({ chatFontScale: 1.5 })).chatFontSize).toBe(20);
    // 0.5 was 6.5px, below anything the pixel slider offers.
    expect(migrateLegacySettings({ chatFontScale: 0.5 }, merge({ chatFontScale: 0.5 })).chatFontSize).toBe(12);
  });

  it('leaves a pixel font size already on file alone', () => {
    const stored = { chatFontScale: 2, chatFontSize: 15 };
    expect(migrateLegacySettings(stored, merge(stored)).chatFontSize).toBe(15);
  });

  it('does not mutate the object it was given', () => {
    const stored = { sfxJoinLeaveEnabled: false };
    const merged = merge(stored);
    migrateLegacySettings(stored, merged);
    expect(merged.sfxLeaveEnabled).toBe(true);
  });

  it('initializes default quickReactions with the curated 24-emoji list', () => {
    const settings = defaultSettings();
    expect(settings.quickReactions).toHaveLength(24);
    expect(settings.quickReactions).toEqual(DEFAULT_QUICK_REACTIONS);
  });
});
