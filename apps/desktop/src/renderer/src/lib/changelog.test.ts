import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseChangelog } from './changelog';

describe('parseChangelog', () => {
  it('reads version, date and bullets', () => {
    const [release] = parseChangelog('## 0.6.4 — 2026-09-10\n\n- One thing.\n- Another thing.\n');
    expect(release).toEqual({
      version: '0.6.4',
      date: '2026-09-10',
      bullets: ['One thing.', 'Another thing.'],
    });
  });

  it('accepts a plain hyphen or an en dash as the separator, and a leading v', () => {
    expect(parseChangelog('## v1.2.3 - 2026-01-01')[0]).toMatchObject({
      version: '1.2.3',
      date: '2026-01-01',
    });
    expect(parseChangelog('## 1.2.3 – 2026-01-01')[0]?.date).toBe('2026-01-01');
  });

  it('leaves the date empty when the heading carries none', () => {
    expect(parseChangelog('## 0.7.0\n- Something.')[0]).toEqual({
      version: '0.7.0',
      date: '',
      bullets: ['Something.'],
    });
  });

  it('splits multiple releases, newest first as written', () => {
    const releases = parseChangelog('# Changelog\n\n## 0.2.0 — b\n- New.\n\n## 0.1.0 — a\n- Old.\n');
    expect(releases.map((r) => r.version)).toEqual(['0.2.0', '0.1.0']);
    expect(releases[1]?.bullets).toEqual(['Old.']);
  });

  it('ignores prose, sub-headings and bullets above the first release', () => {
    const releases = parseChangelog('- preamble bullet\n### Notes\n\n## 0.1.0 — a\nprose\n- Real.\n');
    expect(releases).toHaveLength(1);
    expect(releases[0]?.bullets).toEqual(['Real.']);
  });

  // The update card can be handed empty notes — every pre-0.6.4 release has none.
  it('returns nothing for empty or unrecognised input', () => {
    expect(parseChangelog('')).toEqual([]);
    expect(parseChangelog('just some text\nwith no headings')).toEqual([]);
  });
});

describe('CHANGELOG.md', () => {
  const REPO_ROOT = join(__dirname, '..', '..', '..', '..', '..', '..');
  const releases = parseChangelog(readFileSync(join(REPO_ROOT, 'CHANGELOG.md'), 'utf8'));

  // Fails at `npm test` — CI step 5 — rather than at the build step below it, so
  // a version bump with no notes can't reach a release whose body would be empty.
  it('has a section for the version being shipped', () => {
    const { version } = JSON.parse(
      readFileSync(join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(releases.map((r) => r.version)).toContain(version);
  });

  it('gives every release a date and at least one bullet', () => {
    for (const release of releases) {
      expect(release.date, `${release.version} has no date`).not.toBe('');
      expect(release.bullets.length, `${release.version} has no bullets`).toBeGreaterThan(0);
    }
  });
});
