import { afterEach, describe, expect, it, vi } from 'vitest';
import { REPORT_FORMAT, REPORT_LIMITS, type ReportManifest } from '@chickadee/shared/report';
import worker, { type Env } from './index';
import { issueBody, issueTitle, mintReportId } from './report';

const manifest: ReportManifest = {
  format: REPORT_FORMAT,
  appVersion: '0.7.1',
  electron: '45.0.0',
  os: 'Windows 11',
  gpu: 'GPU',
  description: 'It broke\nsecond line',
  contact: '',
  hasLog: false,
  hasCrash: false,
  crashAt: null,
  createdAt: '2026-10-27T10:00:00.000Z',
};

function makeEnv(over: Partial<Env> = {}, allow = true, allowIssue = true) {
  const puts = new Map<string, unknown>();
  const env = {
    REPORTS: { put: async (key: string, value: unknown) => void puts.set(key, value) } as unknown as R2Bucket,
    REPORT_LIMITER: { limit: async () => ({ success: allow }) },
    ISSUE_LIMITER: { limit: async () => ({ success: allowIssue }) },
    REPORTS_REPO: 'o/r',
    ...over,
  } satisfies Env;
  return { env, puts };
}

function post(parts: Record<string, string | Blob>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(parts)) form.set(k, v);
  return new Request('https://x/', { method: 'POST', body: form, headers });
}

const base = (m: Partial<ReportManifest> = {}) => ({
  manifest: JSON.stringify({ ...manifest, ...m }),
  settings: '{}',
});

afterEach(() => vi.unstubAllGlobals());

describe('handler', () => {
  it('405 on non-POST', async () => {
    const res = await worker.fetch(new Request('https://x/'), makeEnv().env);
    expect(res.status).toBe(405);
  });

  it('411 without Content-Length', async () => {
    const req = new Request('https://x/', { method: 'POST', body: 'x' });
    req.headers.delete('Content-Length');
    expect((await worker.fetch(req, makeEnv().env)).status).toBe(411);
  });

  it('413 by Content-Length', async () => {
    const req = new Request('https://x/', {
      method: 'POST',
      headers: { 'Content-Length': String(REPORT_LIMITS.totalBytes + 1) },
    });
    expect((await worker.fetch(req, makeEnv().env)).status).toBe(413);
  });

  it('429 when limited', async () => {
    const res = await worker.fetch(post(base(), { 'Content-Length': '100' }), makeEnv({}, false).env);
    expect(res.status).toBe(429);
  });

  it('400 on a malformed manifest', async () => {
    const res = await worker.fetch(post({ manifest: '{nope', settings: '{}' }, { 'Content-Length': '100' }), makeEnv().env);
    expect(res.status).toBe(400);
  });

  it('400 when hasLog has no log part', async () => {
    const res = await worker.fetch(post(base({ hasLog: true }), { 'Content-Length': '100' }), makeEnv().env);
    expect(res.status).toBe(400);
  });

  it('413 on an oversize dump', async () => {
    const dump = new Blob([new Uint8Array(REPORT_LIMITS.dumpBytes + 1)]);
    const res = await worker.fetch(post({ ...base({ hasCrash: true }), dump }, { 'Content-Length': '100' }), makeEnv().env);
    expect(res.status).toBe(413);
  });

  it('admits a bundle with every part at its cap, measured by its real Content-Length', async () => {
    // A control character is the costliest in JSON: six bytes each.
    const costly = String.fromCharCode(1);
    const form = new FormData();
    form.set('manifest', JSON.stringify({
      ...manifest,
      description: costly.repeat(REPORT_LIMITS.descriptionChars),
      contact: costly.repeat(REPORT_LIMITS.contactChars),
      hasLog: true,
      hasCrash: true,
    }));
    form.set('settings', `"${'x'.repeat(REPORT_LIMITS.settingsBytes - 2)}"`);
    form.set('log', 'x'.repeat(REPORT_LIMITS.logBytes));
    form.set('dump', new Blob([new Uint8Array(REPORT_LIMITS.dumpBytes)]), 'crash.dmp.gz');
    const encoded = new Response(form);
    const body = await encoded.arrayBuffer();
    const req = new Request('https://x/', {
      method: 'POST',
      body,
      headers: { 'Content-Type': encoded.headers.get('Content-Type')!, 'Content-Length': String(body.byteLength) },
    });
    expect((await worker.fetch(req, makeEnv().env)).status).toBe(200);
  });

  it('stores the bundle and returns an 8-char id', async () => {
    const { env, puts } = makeEnv();
    const res = await worker.fetch(
      post({ ...base({ hasLog: true, hasCrash: true }), log: 'line', dump: new Blob([new Uint8Array(4)]) }, { 'Content-Length': '100' }),
      env,
    );
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    // No GITHUB_TOKEN, so no issue: the marker is what finds it.
    expect([...puts.keys()].sort()).toEqual(
      [...['manifest.json', 'settings.json', 'chickadee.log', 'crash.dmp.gz'].map((f) => `reports/${id}/${f}`), `unfiled/${id}`].sort(),
    );
  });

  describe('a report left without an issue', () => {
    const send = async (env: Env): Promise<string> => {
      const res = await worker.fetch(post(base(), { 'Content-Length': '100' }), env);
      return ((await res.json()) as { id: string }).id;
    };

    it('is marked when GitHub refuses the issue', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { env, puts } = makeEnv({ GITHUB_TOKEN: 'tok' });
      expect(puts.has(`unfiled/${await send(env)}`)).toBe(true);
    });

    it('is not marked once its issue is filed', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 201 })));
      const { env, puts } = makeEnv({ GITHUB_TOKEN: 'tok' });
      await send(env);
      expect([...puts.keys()].some((key) => key.startsWith('unfiled/'))).toBe(false);
    });
  });

  it('files an issue, and a GitHub failure still returns 200', async () => {
    const fetchStub = vi.fn(async () => new Response('no', { status: 500 }));
    vi.stubGlobal('fetch', fetchStub);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { env } = makeEnv({ GITHUB_TOKEN: 'tok' });
    const res = await worker.fetch(post({ ...base({ hasCrash: true }), dump: new Blob([new Uint8Array(4)]) }, { 'Content-Length': '100' }), env);
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    const [url, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/o/r/issues');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['User-Agent']).toBe('chickadee-report-worker');
    const sent = JSON.parse(init.body as string);
    expect(sent.labels).toEqual(['needs-triage', 'crash']);
    expect(sent.title.startsWith(`[${id}] It broke`)).toBe(true);
  });

  it('stores but files no issue past the global issue cap, and marks it under unfiled/ with its title', async () => {
    const fetchStub = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchStub);
    const { env, puts } = makeEnv({ GITHUB_TOKEN: 'tok' }, true, false);
    const res = await worker.fetch(post(base(), { 'Content-Length': '100' }), env);
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    expect(puts.size).toBe(3);
    expect(puts.get(`unfiled/${id}`)).toBe(issueTitle(manifest, id));
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('mintReportId maps bytes onto the Crockford alphabet', () => {
    expect(mintReportId(() => new Uint8Array([0, 1, 10, 31, 32, 33, 18, 19]))).toBe('01AZ01JK');
  });

  it('issueTitle collapses whitespace and cuts at 60', () => {
    expect(issueTitle({ ...manifest, description: 'a   b\nc' }, 'ID')).toBe('[ID] a b');
    expect(issueTitle({ ...manifest, description: 'x'.repeat(70) }, 'ID')).toBe(`[ID] ${'x'.repeat(60)}…`);
  });

  it('issueTitle keeps a mention, a reference or a code span from rendering', () => {
    expect(issueTitle({ ...manifest, description: 'ask @bob about #12 and `x`' }, 'ID')).toBe("[ID] ask @\u200bbob about #\u200b12 and 'x'");
    expect(issueTitle({ ...manifest, description: '@'.repeat(70) }, 'ID')).toBe(`[ID] ${'@\u200b'.repeat(60)}…`);
  });

  it('issueBody fences user text past any backtick run', () => {
    const body = issueBody({ ...manifest, description: 'a ```` b', contact: 'me' }, 'ID');
    expect(body).toContain('`````\na ```` b\n`````');
    expect(body).toContain('### Contact');
    expect(issueBody(manifest, 'ID')).not.toContain('### Contact');
  });
});
