// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { CUSTOM_SFX_SLOTS, defaultSettings } from '@chickadee/shared';
import { CUE_TO_SLOT, SFX_SLOTS, SLOT_TO_SETTING, playCue, type SfxType } from './sfx';
import { writeSetting } from './settings';

// Every cue the app can play, kept in sync with SfxType by hand (there's no
// runtime array to derive it from): this is the regression guard for a
// future cue addition that forgets to add itself to SFX_SLOTS.
const ALL_SFX_TYPES: SfxType[] = [
  'join', 'leave', 'mute', 'unmute', 'mute-other', 'chat', 'chat-mention', 'deafen', 'undeafen',
  'transmit-open', 'transmit-close', 'ptt-blocked', 'kicked', 'locked', 'unlocked', 'chat-unlocked',
  'ownership', 'spotlight-claim', 'spotlight-lose', 'screen-share-start',
  'screen-share-stop', 'transfer-done', 'transfer-failed', 'connection-warn',
  'connection-lost', 'connection-restored', 'space-join', 'space-leave', 'shared-folder-download',
  'watch-start', 'watch-stop', 'file-offer', 'camera-on', 'camera-off', 'peer-camera-on', 'peer-camera-off',
];

describe('SFX_SLOTS', () => {
  it('has an entry for every customizable slot, and no others', () => {
    expect(Object.keys(SFX_SLOTS).sort()).toEqual([...CUSTOM_SFX_SLOTS].sort());
  });

  it('covers every SfxType exactly once across all slots', () => {
    const all = Object.values(SFX_SLOTS).flat();
    expect(all.sort()).toEqual([...ALL_SFX_TYPES].sort());
    expect(new Set(all).size).toBe(all.length); // no duplicates
  });
});

describe('CUE_TO_SLOT', () => {
  it('is the exact inverse of SFX_SLOTS', () => {
    for (const [slot, cues] of Object.entries(SFX_SLOTS)) {
      for (const cue of cues) {
        expect(CUE_TO_SLOT[cue]).toBe(slot);
      }
    }
  });

  it('has an entry for every SfxType', () => {
    for (const type of ALL_SFX_TYPES) {
      expect(CUE_TO_SLOT[type]).toBeDefined();
    }
  });
});

describe('SLOT_TO_SETTING', () => {
  it('names a real setting for every customizable slot, and no others', () => {
    expect(Object.keys(SLOT_TO_SETTING).sort()).toEqual([...CUSTOM_SFX_SLOTS].sort());
    const schema = defaultSettings();
    for (const [slot, key] of Object.entries(SLOT_TO_SETTING)) {
      expect(key in schema, `${slot} -> ${key}`).toBe(true);
      expect(typeof schema[key], `${slot} -> ${key}`).toBe('boolean');
    }
  });
});

describe('playCue', () => {
  // jsdom has no AudioContext, so playSfx is a no-op here and the return value
  // is the observable: whether the gate let the cue through.
  beforeEach(() => {
    writeSetting('sfxEnabled', true);
    writeSetting('status', 'online');
    for (const key of Object.values(SLOT_TO_SETTING)) writeSetting(key, true);
  });

  it('plays when the master and the cue group are both on', () => {
    expect(playCue('kicked')).toBe(true);
  });

  it('is silent while the master toggle is off, whatever the group says', () => {
    writeSetting('sfxEnabled', false);
    for (const cue of ALL_SFX_TYPES) expect(playCue(cue), cue).toBe(false);
  });

  it('gates each cue on its own group and nothing else', () => {
    for (const cue of ALL_SFX_TYPES) {
      const own = SLOT_TO_SETTING[CUE_TO_SLOT[cue]];
      writeSetting(own, false);
      expect(playCue(cue), `${cue} with ${own} off`).toBe(false);
      writeSetting(own, true);

      for (const other of Object.values(SLOT_TO_SETTING)) {
        if (other === own) continue;
        writeSetting(other, false);
        expect(playCue(cue), `${cue} with unrelated ${other} off`).toBe(true);
        writeSetting(other, true);
      }
    }
  });
});

describe('playCue under Do Not Disturb', () => {
  // The partition is the whole point: DND silences what other people cause and
  // leaves the user's own feedback alone. Listed by cue rather than by slot so a
  // cue moved between slots has to be re-read here too.
  const SILENCED: SfxType[] = [
    'join', 'leave', 'chat', 'chat-mention', 'spotlight-claim', 'spotlight-lose',
    'screen-share-start', 'screen-share-stop', 'transfer-done', 'transfer-failed', 'shared-folder-download',
    'file-offer', 'peer-camera-on', 'peer-camera-off',
  ];
  const STILL_AUDIBLE: SfxType[] = [
    'mute', 'unmute', 'ptt-blocked', 'mute-other', 'transmit-open', 'transmit-close',
    'deafen', 'undeafen', 'kicked', 'locked', 'unlocked', 'chat-unlocked', 'ownership',
    'connection-warn', 'connection-lost', 'connection-restored',
    'space-join', 'space-leave',
    'watch-start', 'watch-stop', 'camera-on', 'camera-off',
  ];

  beforeEach(() => {
    writeSetting('sfxEnabled', true);
    writeSetting('status', 'dnd');
    for (const key of Object.values(SLOT_TO_SETTING)) writeSetting(key, true);
  });

  it('silences the cues other people cause', () => {
    for (const cue of SILENCED) expect(playCue(cue), cue).toBe(false);
  });

  it('leaves the user their own feedback and the consequential cues', () => {
    for (const cue of STILL_AUDIBLE) expect(playCue(cue), cue).toBe(true);
  });

  it('accounts for every cue, so a new one cannot land in neither list', () => {
    expect([...SILENCED, ...STILL_AUDIBLE].sort()).toEqual([...ALL_SFX_TYPES].sort());
  });

  it('does not silence anything while idle or online', () => {
    for (const status of ['online', 'away'] as const) {
      writeSetting('status', status);
      for (const cue of SILENCED) expect(playCue(cue), `${cue} while ${status}`).toBe(true);
    }
  });
});
