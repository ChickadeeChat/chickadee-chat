import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const readCss = (name: string): string => stripComments(readFileSync(join(root, name), 'utf8'));
const themeCss = readCss('theme.css');
const css = [themeCss, ...readdirSync(join(root, 'styles')).map((f) => readCss(join('styles', f)))].join('\n');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [readFileSync(path, 'utf8')] : [];
  });
const ts = sources(root).join('\n');

const names = (text: string, re: RegExp): string[] => [...text.matchAll(re)].map((m) => m[1] as string);
// Inline style keys and setProperty calls name a custom property as a quoted string.
const literals = names(ts, /['"](--[\w-]+)['"]/g);
const declared = new Set([...names(css, /(--[\w-]+)\s*:/g), ...literals]);
const read = new Set([...names(css, /var\((--[\w-]+)/g), ...names(ts, /var\((--[\w-]+)/g), ...literals]);

describe('design tokens', () => {
  it('every var(--x) names a declared property', () => {
    expect([...read].filter((n) => !declared.has(n)).sort()).toEqual([]);
  });
  it('every theme.css token is read somewhere', () => {
    const themeTokens = new Set(names(themeCss, /(--[\w-]+)\s*:/g));
    expect([...themeTokens].filter((n) => !read.has(n)).sort()).toEqual([]);
  });
});
