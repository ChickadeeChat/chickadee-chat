import { REPORT_LIMITS, parseReportManifest } from '@chickadee/shared/report';
import { issueBody, issueTitle, mintReportId } from './report';

export interface Env {
  REPORTS: R2Bucket;
  REPORT_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  ISSUE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  REPORTS_REPO: string;
  GITHUB_TOKEN?: string;
}

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

async function fileIssue(env: Env, title: string, body: string, crash: boolean): Promise<boolean> {
  try {
    const res = await fetch(`https://api.github.com/repos/${env.REPORTS_REPO}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'chickadee-report-worker',
      },
      body: JSON.stringify({ title, body, labels: ['needs-triage', ...(crash ? ['crash'] : [])] }),
    });
    if (!res.ok) console.error(`[report] GitHub issue failed: ${res.status}`);
    return res.ok;
  } catch (err) {
    console.error('[report] GitHub issue failed:', err);
    return false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') return fail(405, 'method-not-allowed');
    const length = request.headers.get('Content-Length');
    if (length === null) return fail(411, 'length-required');
    if (Number(length) > REPORT_LIMITS.totalBytes) return fail(413, 'too-large');
    const { success } = await env.REPORT_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
    if (!success) return fail(429, 'rate-limited');

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return fail(400, 'bad-form');
    }

    const manifestPart = form.get('manifest');
    if (typeof manifestPart !== 'string') return fail(400, 'bad-manifest');
    // Every format ever accepted must keep parsing here, since installed builds send theirs for as long as they run.
    const manifest = parseReportManifest(parseJson(manifestPart));
    if (!manifest) return fail(400, 'bad-manifest');

    const settings = form.get('settings');
    if (typeof settings !== 'string') return fail(400, 'bad-settings');
    if (byteLength(settings) > REPORT_LIMITS.settingsBytes) return fail(413, 'settings-too-large');
    if (parseJson(settings) === undefined) return fail(400, 'bad-settings');

    const log = form.get('log');
    if (manifest.hasLog !== (log !== null)) return fail(400, 'log-mismatch');
    if (log !== null && typeof log !== 'string') return fail(400, 'bad-log');
    if (typeof log === 'string' && byteLength(log) > REPORT_LIMITS.logBytes) return fail(413, 'log-too-large');

    const dump = form.get('dump');
    if (manifest.hasCrash !== (dump !== null)) return fail(400, 'dump-mismatch');
    if (dump !== null && typeof dump === 'string') return fail(400, 'bad-dump');
    if (dump !== null && dump.size > REPORT_LIMITS.dumpBytes) return fail(413, 'dump-too-large');

    const id = mintReportId((n) => crypto.getRandomValues(new Uint8Array(n)));
    const prefix = `reports/${id}/`;
    const json = { httpMetadata: { contentType: 'application/json' } };
    await env.REPORTS.put(`${prefix}manifest.json`, JSON.stringify(manifest), json);
    await env.REPORTS.put(`${prefix}settings.json`, settings, json);
    if (typeof log === 'string') {
      await env.REPORTS.put(`${prefix}chickadee.log`, log, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
    }
    if (dump !== null && typeof dump !== 'string') {
      await env.REPORTS.put(`${prefix}crash.dmp.gz`, await dump.arrayBuffer(), {
        httpMetadata: { contentType: 'application/gzip' },
      });
    }

    // One key for every sender, so a flood from rotating IPs still lands in R2 but cannot spam GitHub.
    const filed =
      !!env.GITHUB_TOKEN &&
      (await env.ISSUE_LIMITER.limit({ key: 'global' })).success &&
      (await fileIssue(env, issueTitle(manifest, id), issueBody(manifest, id), manifest.hasCrash));
    // Without an issue only a listing of unfiled/ finds the bundle before the lifecycle rule deletes it.
    if (!filed) await env.REPORTS.put(`unfiled/${id}`, issueTitle(manifest, id), { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
    return Response.json({ id });
  },
};
