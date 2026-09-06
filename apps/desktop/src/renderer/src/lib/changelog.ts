/**
 * Parses CHANGELOG.md's format, which has exactly two readers: About renders the
 * whole bundled file, and UpdateCard renders the ONE section that arrived over
 * the wire in `UpdateInfo.releaseNotes`. scripts/release-notes.mjs extracts that
 * section with its `## …` heading still attached, which is the whole reason one
 * parser covers both and no markdown dependency is needed.
 *
 * Anything unrecognised is skipped rather than throwing: a release published
 * before this existed has an empty body, and the update card has to degrade to
 * its old no-notes rendering rather than break.
 */

export interface ReleaseNote {
  version: string;
  date: string;
  bullets: string[];
}

const HEADING_RE = /^##\s+v?(\S+)(?:\s*[-—–]\s*(.*))?$/;
const BULLET_RE = /^[-*]\s+(.+)$/;

export function parseChangelog(md: string): ReleaseNote[] {
  const releases: ReleaseNote[] = [];
  let current: ReleaseNote | null = null;

  for (const raw of md.split('\n')) {
    const line = raw.trim();

    const heading = HEADING_RE.exec(line);
    if (heading) {
      current = { version: heading[1], date: (heading[2] ?? '').trim(), bullets: [] };
      releases.push(current);
      continue;
    }

    // Bullets before the first heading are prose in the file's preamble.
    const bullet = BULLET_RE.exec(line);
    if (bullet && current) current.bullets.push(bullet[1].trim());
  }

  return releases;
}
