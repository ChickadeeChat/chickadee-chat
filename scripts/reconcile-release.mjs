// Reconcile and publish the GitHub Release for a tag, then prove auto-update can see it.
//
// Why this exists: electron-builder intermittently splits ONE tag's upload across
// TWO release objects — a complete one (installer, portable, latest.yml) plus an
// orphan holding only `installer.exe.blockmap`. Observed on v0.4.3, v0.4.5, v0.4.6,
// v0.5.0 and v0.5.5, so it is normal pipeline behavior, not a fluke. Two ways that
// silently breaks shipping:
//
//   1. `gh release edit <tag> --draft=false` fails 422 "Release.tag_name already
//      exists" — gh looks the release up BY TAG, hits the ambiguity, and sends
//      tag_name back in the PATCH body, which GitHub rejects as a duplicate. The
//      release can stay a draft, and electron-updater ignores drafts entirely.
//   2. GET /releases/latest can resolve to the asset-less orphan, so every
//      installed client asking for latest.yml gets a release that has none.
//
// Both are invisible from a green build. So: fold any orphan's unique assets into
// the real release, delete the orphan, un-draft BY ID with a minimal {draft:false}
// body (no tag_name -> nothing for GitHub to reject), then verify anonymously the
// way electron-updater actually does it.
//
// Idempotent — safe to re-run on an already-correct release.
//
// Usage: node scripts/reconcile-release.mjs [tag]
//   tag defaults to $GITHUB_REF_NAME (set by the tag-triggered Actions workflow).
//   Needs $GH_TOKEN or $GITHUB_TOKEN with contents:write.

import { execFileSync } from 'node:child_process';

const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';
// The file electron-updater fetches. Its presence is what makes a release object
// the real one rather than an orphan.
const MANIFEST = 'latest.yml';

function fail(msg) {
  console.error(`reconcile-release: ${msg}`);
  process.exit(1);
}

function repoFromGitRemote() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
if (!token) fail('no GH_TOKEN / GITHUB_TOKEN in the environment');

const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME;
if (!tag) fail('no tag given (pass one, or set GITHUB_REF_NAME)');

const repo = process.env.GITHUB_REPOSITORY ?? repoFromGitRemote();
if (!repo) fail('could not determine owner/repo (set GITHUB_REPOSITORY)');

const authHeaders = {
  accept: 'application/vnd.github+json',
  authorization: `Bearer ${token}`,
  'x-github-api-version': '2022-11-28',
  'user-agent': 'chickadee-reconcile-release',
};

async function api(path, init = {}) {
  const url = path.startsWith('http') ? path : `${API}${path}`;
  const res = await fetch(url, { ...init, headers: { ...authHeaders, ...init.headers } });
  if (!res.ok) fail(`${init.method ?? 'GET'} ${url} -> HTTP ${res.status}: ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function listReleasesForTag() {
  const out = [];
  for (let page = 1; page <= 5; page += 1) {
    const batch = await api(`/repos/${repo}/releases?per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out.filter((r) => r.tag_name === tag);
}

// Asset bytes come back as a cross-origin redirect to storage. Follow it by hand
// with NO auth header — forwarding one to the storage host is rejected outright.
async function downloadAsset(assetId) {
  const res = await fetch(`${API}/repos/${repo}/releases/assets/${assetId}`, {
    headers: { ...authHeaders, accept: 'application/octet-stream' },
    redirect: 'manual',
  });
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (!location) fail(`asset ${assetId} redirected with no Location header`);
    const followed = await fetch(location);
    if (!followed.ok) fail(`asset ${assetId} download -> HTTP ${followed.status}`);
    return Buffer.from(await followed.arrayBuffer());
  }
  if (!res.ok) fail(`asset ${assetId} download -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function uploadAsset(releaseId, name, bytes) {
  const url = `${UPLOADS}/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  if (!res.ok) fail(`upload ${name} -> HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

const releases = await listReleasesForTag();
if (releases.length === 0) fail(`no release found for tag ${tag} — did the publish step run?`);

// The real release is the one carrying the update manifest. Anything else sharing
// the tag is electron-builder's orphan.
const real = releases.find((r) => r.assets.some((a) => a.name === MANIFEST));
if (!real) {
  fail(
    `none of the ${releases.length} release object(s) for ${tag} contain ${MANIFEST} — ` +
      'the publish genuinely failed; not reconciling',
  );
}
const orphans = releases.filter((r) => r.id !== real.id);

console.log(`reconcile-release: ${tag} -> real release id=${real.id}, ${orphans.length} orphan(s)`);

for (const orphan of orphans) {
  for (const asset of orphan.assets) {
    // Keep the blockmap (electron-updater's differential download wants it)
    // rather than losing it with the orphan. Never clobber the real release's
    // own copy — same name there means nothing to recover.
    if (real.assets.some((a) => a.name === asset.name)) {
      console.log(`  skip ${asset.name} (already on the real release)`);
      continue;
    }
    const bytes = await downloadAsset(asset.id);
    if (bytes.length !== asset.size) {
      fail(`recovered ${asset.name} is ${bytes.length} bytes, expected ${asset.size}`);
    }
    const uploaded = await uploadAsset(real.id, asset.name, bytes);
    console.log(`  recovered ${asset.name} (${bytes.length} bytes) -> asset ${uploaded.id}`);
  }
  await api(`/repos/${repo}/releases/${orphan.id}`, { method: 'DELETE' });
  console.log(`  deleted orphan release id=${orphan.id}`);
}

// Un-draft by id. Sending ONLY draft:false is the point — including tag_name
// (which `gh release edit` does) is what GitHub 422s on.
if (real.draft) {
  await api(`/repos/${repo}/releases/${real.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ draft: false }),
  });
  console.log('  un-drafted the release');
}

// --- verify, rather than trust the mutations above ---

const after = await listReleasesForTag();
if (after.length !== 1) fail(`expected exactly 1 release for ${tag} after reconciling, found ${after.length}`);
if (after[0].draft) fail(`release ${after[0].id} is still a draft — electron-updater ignores drafts`);
if (!after[0].assets.some((a) => a.name === MANIFEST)) fail(`release ${after[0].id} lost ${MANIFEST}`);

const latest = await api(`/repos/${repo}/releases/latest`);
if (latest.id !== real.id) {
  fail(`releases/latest resolves to id=${latest.id} (tag ${latest.tag_name}), expected id=${real.id}`);
}

// The real gate: the anonymous, unauthenticated fetch electron-updater performs.
// A packaged app ships no token, so this is the only check that proves clients
// can see the update at all (a private repo 404s here, for one).
const expectedVersion = tag.replace(/^v/, '');
const manifestUrl = `https://github.com/${repo}/releases/latest/download/${MANIFEST}`;
let manifest = null;
for (let attempt = 1; attempt <= 5; attempt += 1) {
  const res = await fetch(manifestUrl);
  if (res.ok) {
    manifest = await res.text();
    break;
  }
  if (attempt === 5) fail(`anonymous ${manifestUrl} -> HTTP ${res.status} after ${attempt} attempts`);
  await new Promise((r) => setTimeout(r, attempt * 2000));
}

const declared = manifest.match(/^version:\s*(.+)$/m)?.[1]?.trim();
if (declared !== expectedVersion) {
  fail(`${MANIFEST} declares version "${declared}", expected "${expectedVersion}"`);
}

const assetNames = after[0].assets.map((a) => a.name).join(', ');
console.log(`reconcile-release: OK — ${tag} published as id=${real.id}`);
console.log(`  assets: ${assetNames}`);
console.log(`  ${MANIFEST} reachable anonymously, declares version ${declared}`);
