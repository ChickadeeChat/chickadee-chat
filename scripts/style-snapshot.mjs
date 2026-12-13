// Computed-style snapshot harness: renders the real renderer components (via the
// styleSnapshot.surfaces.tsx fixture under vitest + jsdom), loads their HTML into
// headless Edge with the real theme.css/styles.css (and its styles/*.css imports), and records every element's
// computed style in every theme, at rest and with hover / focus / active forced.
//
//   npm run snapshot:styles -- <label>                    snapshot
//   npm run snapshot:styles -- <label> --diff <base>      snapshot, then diff against <base>
//   npm run snapshot:styles -- --diff <a> <b>             diff two existing snapshots
//
// Output lives in .style-snapshot/ (git-ignored). Exit code 1 when a diff is non-empty.
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim();
const outDir = path.join(root, '.style-snapshot');
const rendererDir = path.join(root, 'apps/desktop/src/renderer/src');
const EDGE = process.env.EDGE_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const THEMES = ['dark', 'light', 'void'];

// The page script. Runs inside headless Edge; no backticks or ${} so it can live in a String.raw.
const PAGE_SCRIPT = String.raw`
(async () => {
  const out = document.getElementById('out');
  try {
    const data = JSON.parse(document.getElementById('data').textContent);
    const V = [], vIdx = new Map(), S = [], sIdx = new Map(), R = [], rIdx = new Map();
    let P = null;
    const vid = (s) => { let i = vIdx.get(s); if (i === undefined) { i = V.length; V.push(s); vIdx.set(s, i); } return i; };
    const styleId = (cs) => {
      if (!P) P = Array.from(cs).filter((n) => n.charCodeAt(0) !== 45 || n.charCodeAt(1) !== 45).sort().concat(data.customs);
      const a = new Array(P.length);
      for (let i = 0; i < P.length; i++) a[i] = vid(cs.getPropertyValue(P[i]));
      const k = a.join(',');
      let i = sIdx.get(k);
      if (i === undefined) { i = S.length; S.push(a); sIdx.set(k, i); }
      return i;
    };
    const snap = (win, el) => {
      const cs = win.getComputedStyle(el);
      const m = styleId(cs);
      let b = -1, a = -1, p = -1;
      const pb = win.getComputedStyle(el, '::before');
      if (pb.content !== 'none' && pb.content !== 'normal') b = styleId(pb);
      const pa = win.getComputedStyle(el, '::after');
      if (pa.content !== 'none' && pa.content !== 'normal') a = styleId(pa);
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') p = styleId(win.getComputedStyle(el, '::placeholder'));
      const k = m + ',' + b + ',' + a + ',' + p;
      let id = rIdx.get(k);
      if (id === undefined) { id = R.length; R.push([m, b, a, p]); rIdx.set(k, id); }
      const r = el.getBoundingClientRect();
      return [id, [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(',')];
    };
    const settle = (doc) => {
      doc.body.offsetWidth;
      for (const a of doc.getAnimations()) {
        try { a.finish(); } catch (e) { a.pause(); a.currentTime = 0; }
      }
      doc.body.offsetWidth;
    };
    const TEST = /:(hover|focus-visible|focus-within|active|focus)(?![-\w])/;
    const SUBS = [
      [/:focus-visible/g, '[data-ss-focus-visible]'], [/:focus-within/g, '[data-ss-focus-within]'],
      [/:hover/g, '[data-ss-hover]'], [/:active/g, '[data-ss-active]'], [/:focus(?![-\w])/g, '[data-ss-focus]'],
    ];
    const CLASS_RE = /\.(-?[_a-zA-Z][\w-]*)/g;
    const allClasses = new Set();
    const rewrite = (rules, parent, collect) => {
      for (let i = rules.length - 1; i >= 0; i--) {
        const r = rules[i];
        if (r.type === 1) {
          if (collect) for (const m of r.selectorText.matchAll(CLASS_RE)) allClasses.add(m[1]);
          if (TEST.test(r.selectorText)) {
            let sel = r.selectorText;
            for (const [re, to] of SUBS) sel = sel.replace(re, to);
            try { parent.insertRule(sel + ' { ' + r.style.cssText + ' }', i + 1); } catch (e) { /* a pseudo-element before the state pseudo cannot be forced */ }
          }
        } else if (r.type === 3 && r.styleSheet) {
          rewrite(r.styleSheet.cssRules, r.styleSheet, collect);
        } else if (r.cssRules && r.type !== 7 && r.type !== 8) {
          rewrite(r.cssRules, r, collect);
        }
      }
    };
    const SEL = 'button,a,input,select,textarea,[role=button],[role=menuitem],[role=tab],[role=option],[role=switch],[tabindex]';
    const STATES = [['hover', true], ['active', true], ['focus-within', true], ['focus-visible', false], ['focus', false]];
    const usedClasses = new Set();
    const surfaces = {};
    let nEls = 0, nStates = 0, first = true;
    const html0 = '<!doctype html><html data-theme="' + data.theme + '"><head><meta charset="utf-8">' +
      data.links.map((h) => '<link rel="stylesheet" href="' + h + '">').join('') + '</head><body>';
    for (const s of data.surfaces) {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:absolute;left:0;top:0;border:0;width:' + s.width + 'px;height:' + s.height + 'px';
      const loaded = new Promise((r) => { f.onload = r; });
      f.srcdoc = html0 + s.html + '</body></html>';
      document.body.appendChild(f);
      await loaded;
      const win = f.contentWindow, doc = f.contentDocument;
      await doc.fonts.ready;
      for (const sh of doc.styleSheets) {
        if (sh.href && sh.href.endsWith('styles.css')) {
          rewrite(sh.cssRules, sh, first);
        } else if (sh.href && sh.href.endsWith('theme.css')) {
          rewrite(sh.cssRules, sh, false);
        }
      }
      first = false;
      settle(doc);
      const list = [];
      const walk = (el, path, parent) => {
        const idx = list.length;
        const e = { el, key: path.join('.') + ':' + el.tagName.toLowerCase(), parent, end: idx };
        list.push(e);
        for (let i = 0; i < el.children.length; i++) walk(el.children[i], path.concat(i), idx);
        e.end = list.length - 1;
      };
      for (let i = 0; i < doc.body.children.length; i++) walk(doc.body.children[i], [i], -1);
      const E = {}, rest = new Map();
      for (const e of list) {
        const v = snap(win, e.el);
        rest.set(e.key, v);
        E[e.key] = { c: e.el.getAttribute('class') || '', r: v };
        for (const c of e.el.classList) usedClasses.add(c);
      }
      nEls += list.length;
      const ST = {};
      for (let n = 0; n < list.length; n++) {
        const e = list[n];
        if (!e.el.matches(SEL)) continue;
        for (const [st, anc] of STATES) {
          const attr = 'data-ss-' + st;
          const set = [e.el];
          if (anc) for (let p = e.el.parentElement; p; p = p.parentElement) set.push(p);
          for (const x of set) x.setAttribute(attr, '');
          settle(doc);
          const affected = [];
          for (let p = e.parent; p >= 0; p = list[p].parent) affected.push(list[p]);
          for (let k = n; k <= e.end; k++) affected.push(list[k]);
          const delta = {};
          let any = false;
          for (const x of affected) {
            const v = snap(win, x.el), b = rest.get(x.key);
            if (v[0] !== b[0] || v[1] !== b[1]) { delta[x.key] = v; any = true; }
          }
          for (const x of set) x.removeAttribute(attr);
          settle(doc);
          nStates++;
          if (any) ST[st + '@' + e.key] = delta;
        }
      }
      surfaces[s.name] = { w: s.width, h: s.height, E, ST };
      f.remove();
    }
    out.textContent = JSON.stringify({
      theme: data.theme, P, V, S, R, surfaces,
      classes: { all: [...allClasses].sort(), used: [...usedClasses].sort() },
      stats: { surfaces: data.surfaces.length, elements: nEls, states: nStates },
    });
  } catch (e) {
    out.textContent = 'ERROR ' + (e && e.stack || e);
  }
})();
`;

const fileUrl = (p) => pathToFileURL(p).href;

/** Every custom property the stylesheets or the fixture HTML can set: a computed style lists them in no stable order, so the page reads a fixed set by name. */
function customProps(surfaces) {
  const names = new Set();
  const texts = [
    fs.readFileSync(path.join(rendererDir, 'theme.css'), 'utf8'),
    ...fs.readdirSync(path.join(rendererDir, 'styles')).map((f) => fs.readFileSync(path.join(rendererDir, 'styles', f), 'utf8')),
    ...surfaces.map((s) => s.html),
  ];
  for (const t of texts) for (const m of t.matchAll(/(?<![\w-])(--[a-zA-Z0-9_-]+)\s*:/g)) names.add(m[1]);
  return [...names].sort();
}

function buildLinks() {
  const fonts = [400, 500, 700, 900].map((w) => path.join(root, `node_modules/@fontsource/outfit/${w}.css`));
  const sheets = [...fonts, path.join(rendererDir, 'theme.css'), path.join(rendererDir, 'styles.css')];
  for (const s of sheets) if (!fs.existsSync(s)) throw new Error(`missing stylesheet ${s}`);
  return sheets.map(fileUrl);
}

function runTheme(theme, surfaces, links, customs) {
  const data = JSON.stringify({ theme, links, surfaces, customs }).replace(/</g, '\\u003c');
  const html =
    '<!doctype html><html><head><meta charset="utf-8"></head><body><pre id="out">PENDING</pre>' +
    `<script id="data" type="application/json">${data}</script><script>${PAGE_SCRIPT}</script></body></html>`;
  const page = path.join(outDir, `harness-${theme}.html`);
  fs.writeFileSync(page, html);
  const dump = path.join(outDir, `dump-${theme}.html`);
  const fd = fs.openSync(dump, 'w');
  const profile = path.join(outDir, 'edge-profile');
  const res = spawnSync(
    EDGE,
    [
      '--headless', '--disable-gpu', '--dump-dom', '--virtual-time-budget=60000',
      '--window-size=1600,1000', '--allow-file-access-from-files', '--no-first-run',
      `--user-data-dir=${profile}`, fileUrl(page),
    ],
    { stdio: ['ignore', fd, 'ignore'], timeout: 540000 },
  );
  fs.closeSync(fd);
  if (res.error) throw res.error;
  const text = fs.readFileSync(dump, 'utf8');
  const m = /<pre id="out">([\s\S]*?)<\/pre>/.exec(text);
  if (!m) throw new Error(`no output from Edge for ${theme} (exit ${res.status})`);
  const body = m[1].replace(/&nbsp;/g, '\u00a0').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  if (body === 'PENDING' || body.startsWith('ERROR')) throw new Error(`harness ${theme}: ${body.slice(0, 2000)}`);
  fs.unlinkSync(dump);
  return JSON.parse(body);
}

function snapshot(label) {
  fs.mkdirSync(outDir, { recursive: true });
  const t0 = Date.now();
  const vitest = path.join(root, 'node_modules/vitest/vitest.mjs');
  const fx = spawnSync(process.execPath, [vitest, 'run', '--config', 'vitest.styles.config.ts'], {
    cwd: path.join(root, 'apps/desktop'),
    stdio: 'inherit',
  });
  if (fx.status !== 0) throw new Error('fixture run failed');
  const surfaces = JSON.parse(fs.readFileSync(path.join(outDir, 'surfaces.json'), 'utf8'));
  const links = buildLinks();
  const customs = customProps(surfaces);
  const themes = {};
  for (const t of THEMES) themes[t] = runTheme(t, surfaces, links, customs);

  const first = themes[THEMES[0]];
  const used = new Set(first.classes.used);
  for (const t of THEMES) for (const c of themes[t].classes.used) used.add(c);
  const uncovered = first.classes.all.filter((c) => !used.has(c));
  const allCount = first.classes.all.length;
  const coverage = 1 - uncovered.length / allCount;
  for (const t of THEMES) delete themes[t].classes;
  const stats = {
    surfaces: surfaces.length,
    elements: THEMES.reduce((n, t) => n + themes[t].stats.elements, 0),
    states: THEMES.reduce((n, t) => n + themes[t].stats.states, 0),
    classSelectors: allCount,
    coveredClasses: allCount - uncovered.length,
    coverage,
  };
  const file = path.join(outDir, `${label}.json`);
  fs.writeFileSync(file, JSON.stringify({ label, stats, themes }));
  fs.writeFileSync(path.join(outDir, `${label}.uncovered.txt`), uncovered.join('\n') + '\n');
  const mb = (fs.statSync(file).size / 1048576).toFixed(1);
  console.log(
    `snapshot ${label}: ${stats.surfaces} surfaces, ${stats.elements} elements (all themes), ${stats.states} states, ` +
      `coverage ${(coverage * 100).toFixed(1)}% (${stats.coveredClasses}/${stats.classSelectors} class selectors), ` +
      `${mb} MB, ${((Date.now() - t0) / 1000).toFixed(0)}s`,
  );
}

// ── diff ──────────────────────────────────────────────────────────────

function load(label) {
  const file = path.join(outDir, `${label}.json`);
  if (!fs.existsSync(file)) throw new Error(`no snapshot ${file}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Content-addressed view of one theme run, so record ids from two snapshots compare by value. */
function view(t) {
  const sCache = [];
  const props = (i) => (sCache[i] ??= t.S[i].map((v) => t.V[v]));
  const recCache = [];
  const rec = (id) =>
    (recCache[id] ??= t.R[id].map((s) => (s < 0 ? null : props(s))));
  const sig = (id) => JSON.stringify(rec(id));
  return { rec, sig, P: t.P };
}

function propDiffs(Pa, Pb, a, b, label, out) {
  const ib = new Map(Pb.map((n, i) => [n, i]));
  for (const [pi, name] of [['main', ''], ['::before', '::before '], ['::after', '::after '], ['::placeholder', '::placeholder ']].entries()) {
    const x = a[pi], y = b[pi];
    if (!x && !y) continue;
    if (!x || !y) {
      out.push(`${label}${name[1]}${name[0]} ${x ? 'removed' : 'added'}`);
      continue;
    }
    const seen = new Set();
    for (let i = 0; i < Pa.length; i++) {
      seen.add(Pa[i]);
      const j = ib.get(Pa[i]);
      const yv = j === undefined ? '(absent)' : y[j];
      if (x[i] !== yv) out.push(`${label}${name[1]}${Pa[i]}: ${x[i]} → ${yv}`);
    }
    for (let j = 0; j < Pb.length; j++) if (!seen.has(Pb[j])) out.push(`${label}${name[1]}${Pb[j]}: (absent) → ${y[j]}`);
  }
}

function diffSnapshots(aLabel, bLabel) {
  const A = load(aLabel), B = load(bLabel);
  const lines = [];
  let count = 0;
  for (const theme of THEMES) {
    const ta = A.themes[theme], tb = B.themes[theme];
    const va = view(ta), vb = view(tb);
    const samePN = JSON.stringify(va.P) === JSON.stringify(vb.P);
    for (const name of new Set([...Object.keys(ta.surfaces), ...Object.keys(tb.surfaces)])) {
      const sa = ta.surfaces[name], sb = tb.surfaces[name];
      const found = [];
      const flush = () => {
        if (found.length === 0) return;
        lines.push(`surface ${name}`);
        for (const [head, items] of found) {
          lines.push(`  ${head}`);
          for (const it of items) lines.push(`    ${it}`);
        }
        found.length = 0;
      };
      if (!sa || !sb) {
        lines.push(`surface ${name} [${theme}]: ${sa ? 'removed' : 'added'}`);
        count++;
        continue;
      }
      const desc = (key, e) => `${key} .${(e.c || '').split(/\s+/).filter(Boolean).join('.')}`;
      const elDesc = (key) => {
        const ea = sa.E[key], eb = sb.E[key];
        if (ea && eb && ea.c !== eb.c) return `${desc(key, ea)}  =>  .${eb.c.split(/\s+/).filter(Boolean).join('.')}`;
        return desc(key, ea ?? eb);
      };
      const groups = new Map();
      const push = (key, text) => {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(text);
      };
      for (const key of Object.keys(sa.E)) {
        if (!sb.E[key]) { push(key, `[${theme}] removed`); count++; }
      }
      for (const key of Object.keys(sb.E)) {
        if (!sa.E[key]) { push(key, `[${theme}] added`); count++; }
      }
      for (const key of Object.keys(sa.E)) {
        const ra = sa.E[key]?.r, rb = sb.E[key]?.r;
        if (!ra || !rb) continue;
        const items = [];
        if (!samePN || va.sig(ra[0]) !== vb.sig(rb[0])) propDiffs(va.P, vb.P, va.rec(ra[0]), vb.rec(rb[0]), `[${theme}] `, items);
        if (ra[1] !== rb[1]) items.push(`[${theme}] rect: ${ra[1]} → ${rb[1]}`);
        for (const it of items) { push(key, it); count++; }
      }
      const triggers = new Set([...Object.keys(sa.ST), ...Object.keys(sb.ST)]);
      for (const trig of triggers) {
        const da = sa.ST[trig] ?? {}, db = sb.ST[trig] ?? {};
        const st = trig.slice(0, trig.indexOf('@'));
        for (const key of new Set([...Object.keys(da), ...Object.keys(db)])) {
          if (!sa.E[key] || !sb.E[key]) continue;
          const ra = da[key] ?? sa.E[key].r, rb = db[key] ?? sb.E[key].r;
          const items = [];
          const label = `[${theme}:${st}${key === trig.slice(trig.indexOf('@') + 1) ? '' : ' via ' + trig.slice(trig.indexOf('@') + 1)}] `;
          if (!samePN || va.sig(ra[0]) !== vb.sig(rb[0])) propDiffs(va.P, vb.P, va.rec(ra[0]), vb.rec(rb[0]), label, items);
          if (ra[1] !== rb[1]) items.push(`${label}rect: ${ra[1]} → ${rb[1]}`);
          for (const it of items) { push(key, it); count++; }
        }
      }
      for (const [key, items] of groups) found.push([elDesc(key), items]);
      flush();
    }
  }
  const file = path.join(outDir, `${aLabel}-vs-${bLabel}.diff.txt`);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const cap = 300;
  console.log(lines.slice(0, cap).join('\n'));
  if (lines.length > cap) console.log(`... ${lines.length - cap} more lines in ${file}`);
  console.log(`${count} difference${count === 1 ? '' : 's'} between ${aLabel} and ${bLabel}`);
  return count;
}

// ── main ──────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const di = args.indexOf('--diff');
const rest = args.filter((a) => a !== '--diff');
try {
  if (di >= 0 && di === 0) {
    if (rest.length !== 2) throw new Error('usage: --diff <a> <b>');
    process.exit(diffSnapshots(rest[0], rest[1]) === 0 ? 0 : 1);
  }
  if (rest.length < 1) throw new Error('usage: snapshot:styles -- <label> [--diff <base>] | --diff <a> <b>');
  const label = rest[0];
  // surfaces.json is the fixture's own output in the same folder.
  if (label === 'surfaces') throw new Error('"surfaces" is reserved; pick another label');
  snapshot(label);
  if (di > 0) {
    if (rest.length < 2) throw new Error('--diff needs a base label');
    process.exit(diffSnapshots(rest[1], label) === 0 ? 0 : 1);
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
}
