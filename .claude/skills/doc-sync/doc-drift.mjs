#!/usr/bin/env node
// Lists what the docs name that the tree no longer has: code identifiers and
// file paths in backticks, relative links, and any em-dash in the repo. It
// matches names, not meaning: a renamed helper shows up here, a changed rule
// under an unchanged name does not.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Cited on purpose though absent from the tree: other APIs' names (TypeScript, Claude Code, GitHub, the
// web platform), placeholders, runtime or hypothetical files, and docs/adr/ (created with the first ADR)
const ABSENT = new Set([
  'createPrinter', 'createSourceFile', 'removeComments', 'transpileModule',
  'SubagentStop', 'SendMessage', 'baseRef',
  'authorAssociation', 'FIRST_TIME_CONTRIBUTOR',
  'MediaCapabilities', 'encodingInfo', 'restrictOwnAudio', 'rmdirSync',
  'oldKey', 'newKey', 'link',
  'DirectML', 'toLocale', 'MediaStreamAudioDestinationNode', 'GraphicsCapture', 'TIME_CRITICAL',
  'contentAlignment', 'useMultipleRangeRequest', 'ExecShellAsUser',
  'ChickadeeChat/chickadeechat.github.io',
  'TotalProcessorTime', 'VideoCaptureService', 'qualityLimitationReason', 'RegisterHotKey', 'phoneRegex',
  'RIDEV_INPUTSINK', 'uiAccess', 'GetFirewallStatus', 'setCertificateVerifyProc', 'clearCache',
  'spaceHosts',
  'docs/adr/', 'userData/chat-history.json', 'index.mjs', 'resources/app-update.yml',
  '.cache/port.mjs', '.cache/voice-pack/', '.cache/ab/',
]);

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 29 });
// git grep and git check-ignore exit 1 for "nothing found"
const gitOrEmpty = (...args) => {
  try {
    return git(...args);
  } catch (err) {
    if (err.status === 1) return '';
    throw err;
  }
};

process.chdir(git('rev-parse', '--show-toplevel').trim());

const files = git('ls-files', '-co', '--exclude-standard').split('\n').filter((f) => f && existsSync(f));
const docs = files.filter((f) => f.endsWith('.md') && f !== 'CHANGELOG.md');

const WORD = /[A-Za-z_$][\w$]*/g;
// camelCase, PascalCase with two humps, or UPPER_SNAKE: plain words in backticks are too often English
const isCodeName = (t) => t.length >= 4 && (/[a-z][A-Z]/.test(t) || /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(t));
// a path ends in an extension or `/` (`origin/main`, `0/cap` do not); a `../` one is relative to some file the doc names
const isPath = (s) =>
  (/^[\w.][\w.@-]*\/[\w.@/-]*(\.\w+|\/)$/.test(s) && !s.startsWith('../')) || /^[\w.-]+\.(tsx?|mjs|cjs|css)$/.test(s);

const names = new Map();
const paths = new Map();
const links = [];
const note = (map, key, where) => (map.get(key) ?? map.set(key, new Set()).get(key)).add(where);

for (const doc of docs) {
  readFileSync(doc, 'utf8').split('\n').forEach((line, i) => {
    const where = `${doc}:${i + 1}`;
    for (const [, span] of line.matchAll(/`([^`]+)`/g)) {
      if (ABSENT.has(span)) continue;
      if (isPath(span)) note(paths, span, where);
      else for (const [token] of span.matchAll(WORD)) if (isCodeName(token) && !ABSENT.has(token)) note(names, token, where);
    }
    for (const [, target] of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const file = target.split('#')[0];
      if (file && !ABSENT.has(file) && !/^[a-z]+:/i.test(file) && !existsSync(join(dirname(doc), file))) links.push(`${where}  ${target}`);
    }
  });
}

// every word of every text file outside the docs, read once: one git grep -f per name list took 11 s
const found = new Set(gitOrEmpty('grep', '--untracked', '-I', '-h', '-e', '', '--', '.', ':!*.md').match(WORD));

const pathExists = (p) => {
  const dir = p.endsWith('/') ? p : `${p}/`;
  return files.some((f) => f === p || f.endsWith(`/${p}`) || f.startsWith(dir) || f.includes(`/${dir}`)) ||
    gitOrEmpty('check-ignore', '--no-index', '--', p) !== '';
};

const report = (title, rows) => {
  if (!rows.length) return 0;
  console.log(`\n== ${title}`);
  for (const row of rows) console.log(row);
  return rows.length;
};
const rows = (map, keep) => [...map].filter(([key]) => keep(key)).map(([key, where]) => `${key}  ${[...where].join(' ')}`);

const total =
  report('names in docs found nowhere in the tree', rows(names, (n) => !found.has(n))) +
  report('paths in docs that do not exist', rows(paths, (p) => !pathExists(p))) +
  report('relative links that do not resolve', links) +
  // third-party notices are upstream text reproduced verbatim
  report('em-dashes', gitOrEmpty('grep', '--untracked', '-I', '-n', '-F', String.fromCharCode(0x2014), '--', '.', ':!apps/desktop/resources/licenses/').split('\n').filter(Boolean));

console.log(total ? `\n${total} finding(s)` : 'no drift found');
process.exitCode = total ? 1 : 0;
