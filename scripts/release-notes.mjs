#!/usr/bin/env node
// Extracts the CHANGELOG.md section for the version being built into
// apps/desktop/release-notes.md, which electron-builder's
// `releaseInfo.releaseNotesFile` turns into BOTH the GitHub release body and the
// `releaseNotes` field of latest.yml — the latter being what actually reaches an
// installed app's update prompt.
//
// The section keeps its own `## …` heading so the renderer's parseChangelog()
// reads it unchanged; don't strip it here.
//
// Runs as root package.json's `predist`/`prerelease`. It fails rather than
// writing an empty file: a release whose body is blank is exactly the state this
// exists to end, and electron-builder writes the body on release CREATE only —
// nothing downstream would ever repair it.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');

const { version } = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'));
const lines = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').split('\n');

const isHeading = (line) => line.startsWith('## ');
const start = lines.findIndex((line) => isHeading(line) && line.slice(3).trim().replace(/^v/, '').split(/\s/)[0] === version);

if (start === -1) {
  console.error(
    `release-notes: CHANGELOG.md has no "## ${version}" section.\n` +
      `Draft one with /patch-notes, edit it, then build again.`,
  );
  process.exit(1);
}

const rest = lines.slice(start + 1).findIndex(isHeading);
const end = rest === -1 ? lines.length : start + 1 + rest;
const notes = lines.slice(start, end).join('\n').trim() + '\n';

writeFileSync(join(DESKTOP, 'release-notes.md'), notes);
console.log(`release-notes: wrote ${notes.split('\n').length - 1} lines for ${version}`);
