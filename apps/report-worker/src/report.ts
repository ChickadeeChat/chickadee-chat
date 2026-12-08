import type { ReportManifest } from '@chickadee/shared/report';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function mintReportId(random: (n: number) => Uint8Array): string {
  let id = '';
  for (const byte of random(8)) id += CROCKFORD[byte & 31];
  return id;
}

export function issueTitle(manifest: ReportManifest, id: string): string {
  const line = manifest.description.split('\n')[0]!.replace(/\s+/g, ' ').trim();
  const cut = line.length > 60 ? `${line.slice(0, 60)}…` : line;
  // A title cannot be fenced like the body: a zero-width space stops @ mentioning and # linking, and no backtick opens a code span.
  return `[${id}] ${cut.replace(/[@#]/g, '$&\u200b').replace(/`/g, "'")}`;
}

/** Backtick fence one longer than the longest run inside, so user text can never close it. */
function fenced(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}\n${fence}`;
}

export function issueBody(manifest: ReportManifest, id: string): string {
  const meta = [
    `report id: ${id}`,
    `app version: ${manifest.appVersion}`,
    `electron: ${manifest.electron}`,
    `os: ${manifest.os}`,
    `gpu: ${manifest.gpu}`,
    `created: ${manifest.createdAt}`,
    `crash at: ${manifest.crashAt ?? 'none'}`,
    `has log: ${manifest.hasLog}`,
    `has crash: ${manifest.hasCrash}`,
    `r2 prefix: reports/${id}/`,
  ].join('\n');
  const parts = [fenced(meta), '### Description', fenced(manifest.description)];
  if (manifest.contact !== '') parts.push('### Contact', fenced(manifest.contact));
  return parts.join('\n\n');
}
