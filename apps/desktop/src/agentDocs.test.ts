import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const CORE = '.agents/AGENTS.md';
// The core loads into every agent session; past this, detail belongs in a topic doc.
const CORE_BUDGET_BYTES = 16_000;
const NON_TOPIC_DOCS = new Set(['domain', 'issue-tracker', 'triage-labels']);

const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const mdIn = (dir: string): string[] =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.md'))
    .map((f) => `${dir}/${f}`);

const RULES = mdIn('.claude/rules');
const TOPICS = mdIn('docs/agents').filter((f) => !NON_TOPIC_DOCS.has(f.slice('docs/agents/'.length, -3)));
const DOCS = [CORE, 'CLAUDE.md', ...mdIn('docs/agents'), ...RULES];

function brokenLinks(file: string): string[] {
  const links = [...read(file).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
  return links
    .filter((l) => !/^[a-z]+:/.test(l) && !l.startsWith('#'))
    .filter((l) => !existsSync(join(ROOT, dirname(file), l.split('#')[0])))
    .map((l) => `${file} -> ${l}`);
}

function globToRegExp(glob: string): RegExp {
  const src = glob
    .split('**/')
    .map((part) =>
      part
        .split('**')
        .map((p) => p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
        .join('.*'),
    )
    .join('(?:.*/)?');
  return new RegExp(`^${src}$`);
}

describe('agent docs', () => {
  it('CLAUDE.md imports the core', () => {
    expect(read('CLAUDE.md')).toMatch(/^@\.agents\/AGENTS\.md$/m);
  });

  it('keeps the always-loaded core under its budget', () => {
    expect(Buffer.byteLength(read(CORE))).toBeLessThan(CORE_BUDGET_BYTES);
  });

  it('every relative link resolves', () => {
    expect(DOCS.flatMap(brokenLinks)).toEqual([]);
  });

  it('the core points at every topic doc', () => {
    const core = read(CORE);
    expect(TOPICS.filter((t) => !core.includes(`(../${t})`))).toEqual([]);
  });

  it('every topic doc has a path-scoped rule pointing at it, and nothing else', () => {
    const pointed = RULES.map((r) => read(r).match(/\(\.\.\/\.\.\/(docs\/agents\/[\w-]+\.md)\)/)?.[1]);
    expect(pointed.every(Boolean)).toBe(true);
    expect([...pointed].sort()).toEqual([...TOPICS].sort());
  });

  it("every rule's path globs still match a tracked file", () => {
    const files = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' }).split('\n');
    const stale = RULES.flatMap((r) =>
      [...read(r).matchAll(/^ {2}- "([^"]+)"$/gm)]
        .map((m) => m[1])
        .filter((g) => !files.some((f) => globToRegExp(g).test(f)))
        .map((g) => `${r}: ${g}`),
    );
    expect(stale).toEqual([]);
  });
});
