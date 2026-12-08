import { describe, expect, it } from 'vitest';
import {
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_SOUNDBOARD_DURATION_MS,
  MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
  sanitizeSoundboardIcon,
  sanitizeSoundboardClipMeta,
  sanitizeSoundboardClips,
  sanitizeSoundboardTriggerSource,
  sanitizeCustomSfxSlot,
} from './soundboardSanitize';
import { MAX_SOUNDBOARD_ICON_NAME_LEN } from './soundboardIcons';

describe('sanitizeSoundboardIcon', () => {
  it('accepts an allowlisted name', () => {
    expect(sanitizeSoundboardIcon('bell')).toBe('bell');
    expect(sanitizeSoundboardIcon('waves-horizontal')).toBe('waves-horizontal');
  });

  it('returns undefined for anything off the allowlist', () => {
    expect(sanitizeSoundboardIcon('not-a-real-icon')).toBeUndefined();
    expect(sanitizeSoundboardIcon('Bell')).toBeUndefined(); // canonical ids are lowercase kebab
    expect(sanitizeSoundboardIcon('')).toBeUndefined();
  });

  it('rejects inherited Object properties', () => {
    // The Set has no prototype chain, unlike the renderer's icon map: this is
    // the same class of hole resolveSoundboardIcon guards against.
    expect(sanitizeSoundboardIcon('constructor')).toBeUndefined();
    expect(sanitizeSoundboardIcon('toString')).toBeUndefined();
    expect(sanitizeSoundboardIcon('__proto__')).toBeUndefined();
  });

  it('rejects non-strings and an over-long string', () => {
    for (const bad of [null, undefined, 42, {}, ['bell']]) {
      expect(sanitizeSoundboardIcon(bad)).toBeUndefined();
    }
    // Length is checked BEFORE the set lookup so a huge string is never hashed.
    expect(sanitizeSoundboardIcon('a'.repeat(MAX_SOUNDBOARD_ICON_NAME_LEN + 1))).toBeUndefined();
  });
});

describe('sanitizeSoundboardClipMeta', () => {
  const hash = 'a'.repeat(64);

  it('passes a well-formed entry through', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'Air Horn', durationMs: 2500, sizeBytes: 40_000, group: 'Party' }),
    ).toEqual({
      hash,
      name: 'Air Horn',
      durationMs: 2500,
      sizeBytes: 40_000,
      group: 'Party',
    });
  });

  it('rejects an invalid hash', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash: 'not-a-hash', name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' }),
    ).toBeNull();
  });

  it('rejects an empty name', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: '', durationMs: 100, sizeBytes: 100, group: 'c' })).toBeNull();
  });

  it('rejects an empty group', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: '' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100 }),
    ).toBeNull();
  });

  it('clamps an over-long group rather than rejecting', () => {
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c'.repeat(500),
    });
    expect(entry!.group).toHaveLength(MAX_SOUNDBOARD_GROUP_NAME_LEN);
  });

  it('carries an allowlisted icon through', () => {
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c', icon: 'bell' }),
    ).toMatchObject({ icon: 'bell' });
  });

  it('STRIPS an unrecognized icon rather than dropping the clip', () => {
    // A newer peer picking an icon this build doesn't know must still get its
    // clip rendered: losing the whole entry over a cosmetic field would be absurd.
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c',
      icon: 'not-a-real-icon',
    });
    expect(entry).not.toBeNull();
    expect(entry).not.toHaveProperty('icon');
  });

  it('leaves the icon key ABSENT (never null or empty) when there is none', () => {
    // Absent, the shape deriveSharedClipMeta advertises, so the two can't drift
    // apart on the wire.
    const entry = sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' });
    expect(entry).not.toHaveProperty('icon');
    for (const bad of [null, '', 42, {}, ['bell']]) {
      const stripped = sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: 100,
        group: 'c',
        icon: bad,
      });
      expect(stripped).not.toBeNull();
      expect(stripped).not.toHaveProperty('icon');
    }
  });

  it('carries a valid colour through, normalized to lowercase', () => {
    // Unlike icon, colour has a canonical form: two clients writing #8B5CF6 and
    // #8b5cf6 must produce the same advertised bytes.
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c', color: '#8B5CF6' }),
    ).toMatchObject({ color: '#8b5cf6' });
  });

  it('STRIPS a malformed colour rather than dropping the clip', () => {
    const entry = sanitizeSoundboardClipMeta({
      hash,
      name: 'x',
      durationMs: 100,
      sizeBytes: 100,
      group: 'c',
      color: 'red; drop table',
    });
    expect(entry).toMatchObject({ name: 'x' });
    expect(entry).not.toHaveProperty('color');
  });

  it('leaves the colour key ABSENT (never null or empty) when there is none', () => {
    // Absent must be byte-identical to what a pre-colour client sends.
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 100, group: 'c' }),
    ).not.toHaveProperty('color');
    for (const bad of [null, '', 42, {}, ['#ffffff'], '#fff', 'rgb(0,0,0)']) {
      const stripped = sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: 100,
        group: 'c',
        color: bad,
      });
      expect(stripped).not.toBeNull();
      expect(stripped).not.toHaveProperty('color');
    }
  });

  it('rejects a negative, non-finite, or over-cap duration', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: -1, sizeBytes: 100, group: 'c' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: Infinity, sizeBytes: 100, group: 'c' }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: MAX_SOUNDBOARD_DURATION_MS + 1,
        sizeBytes: 100,
        group: 'c',
      }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: MAX_SOUNDBOARD_DURATION_MS,
        sizeBytes: 100,
        group: 'c',
      }),
    ).not.toBeNull();
  });

  it('rejects a negative, non-integer, or over-cap size', () => {
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: -1, group: 'c' })).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100, sizeBytes: 1.5, group: 'c' }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: MAX_SOUNDBOARD_CLIP_SIZE_BYTES + 1,
        group: 'c',
      }),
    ).toBeNull();
    expect(
      sanitizeSoundboardClipMeta({
        hash,
        name: 'x',
        durationMs: 100,
        sizeBytes: MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
        group: 'c',
      }),
    ).not.toBeNull();
  });

  it('clamps an over-long name rather than rejecting', () => {
    const entry = sanitizeSoundboardClipMeta({ hash, name: 'x'.repeat(500), durationMs: 100, sizeBytes: 100, group: 'c' });
    expect(entry!.name).toHaveLength(MAX_SOUNDBOARD_CLIP_NAME_LEN);
  });

  it('rejects non-objects and missing fields', () => {
    expect(sanitizeSoundboardClipMeta(null)).toBeNull();
    expect(sanitizeSoundboardClipMeta('x')).toBeNull();
    expect(sanitizeSoundboardClipMeta({ hash })).toBeNull();
    expect(sanitizeSoundboardClipMeta({ hash, name: 'x', durationMs: 100 })).toBeNull();
  });
});

describe('sanitizeSoundboardClips', () => {
  const hash1 = '1'.repeat(64);
  const hash2 = '2'.repeat(64);

  it('returns [] for non-arrays', () => {
    expect(sanitizeSoundboardClips(undefined)).toEqual([]);
    expect(sanitizeSoundboardClips('x')).toEqual([]);
  });

  it('drops malformed entries and keeps the rest', () => {
    expect(
      sanitizeSoundboardClips([
        { hash: hash1, name: 'A', durationMs: 100, sizeBytes: 100, group: 'Party' },
        null,
        { hash: 'bad', name: 'B', durationMs: 100, sizeBytes: 100, group: 'Party' },
        { hash: hash2, name: 'C', durationMs: 200, sizeBytes: 200, group: 'Party' },
      ]),
    ).toEqual([
      { hash: hash1, name: 'A', durationMs: 100, sizeBytes: 100, group: 'Party' },
      { hash: hash2, name: 'C', durationMs: 200, sizeBytes: 200, group: 'Party' },
    ]);
  });

  it('de-duplicates by hash (first wins) and caps the list length', () => {
    const deduped = sanitizeSoundboardClips([
      { hash: hash1, name: 'First', durationMs: 100, sizeBytes: 100, group: 'Party' },
      { hash: hash1, name: 'Second', durationMs: 200, sizeBytes: 200, group: 'Party' },
    ]);
    expect(deduped).toEqual([{ hash: hash1, name: 'First', durationMs: 100, sizeBytes: 100, group: 'Party' }]);

    const many = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 10 }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: 'Party',
    }));
    expect(sanitizeSoundboardClips(many)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('accepts exactly the cap however many groups the clips are spread over', () => {
    // The positive proof the group axis is gone: 5 distinct groups at the
    // clip boundary, where the old two-group rule would have kept only 2.
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: `C${i % 5}`,
    }));
    expect(sanitizeSoundboardClips(clips)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('truncates at the count cap regardless of group', () => {
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS + 1 }, (_, i) => ({
      hash: i.toString().padStart(64, '0'),
      name: `clip-${i}`,
      durationMs: 100,
      sizeBytes: 100,
      group: i < 6 ? 'A' : 'B',
    }));
    expect(sanitizeSoundboardClips(clips)).toHaveLength(MAX_ACTIVE_SOUNDBOARD_CLIPS);
  });

  it('keeps every distinct group: the count cap is the only axis', () => {
    const result = sanitizeSoundboardClips([
      { hash: hash1, name: 'A1', durationMs: 100, sizeBytes: 100, group: 'A' },
      { hash: hash2, name: 'B1', durationMs: 100, sizeBytes: 100, group: 'B' },
      { hash: '3'.repeat(64), name: 'C1', durationMs: 100, sizeBytes: 100, group: 'C' },
      { hash: '4'.repeat(64), name: 'A2', durationMs: 100, sizeBytes: 100, group: 'A' },
    ]);
    expect(result.map((c) => c.name)).toEqual(['A1', 'B1', 'C1', 'A2']);
  });
});

describe('sanitizeCustomSfxSlot', () => {
  it('accepts every known slot id', () => {
    expect(sanitizeCustomSfxSlot('join')).toBe('join');
    expect(sanitizeCustomSfxSlot('leave')).toBe('leave');
    expect(sanitizeCustomSfxSlot('spaceJoin')).toBe('spaceJoin');
    expect(sanitizeCustomSfxSlot('spaceLeave')).toBe('spaceLeave');
    expect(sanitizeCustomSfxSlot('connection')).toBe('connection');
  });

  it('rejects anything else', () => {
    // The retired slot that `join`/`leave` replaced: a stale renderer must not
    // be able to write to a path outside the current allowlist.
    expect(sanitizeCustomSfxSlot('joinLeave')).toBeNull();
    expect(sanitizeCustomSfxSlot('')).toBeNull();
    expect(sanitizeCustomSfxSlot(null)).toBeNull();
    expect(sanitizeCustomSfxSlot(undefined)).toBeNull();
    expect(sanitizeCustomSfxSlot('../../etc/passwd')).toBeNull();
  });
});

describe('sanitizeSoundboardTriggerSource', () => {
  it('accepts "preset" and "custom"', () => {
    expect(sanitizeSoundboardTriggerSource('preset')).toBe('preset');
    expect(sanitizeSoundboardTriggerSource('custom')).toBe('custom');
  });

  it('rejects anything else', () => {
    expect(sanitizeSoundboardTriggerSource('other')).toBeNull();
    expect(sanitizeSoundboardTriggerSource('')).toBeNull();
    expect(sanitizeSoundboardTriggerSource(null)).toBeNull();
    expect(sanitizeSoundboardTriggerSource(undefined)).toBeNull();
  });
});
