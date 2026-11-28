// The GitHub half shared by the asset publish scripts: the `assets` prerelease the app downloads the voice pack
// from and links the LAME source in, plus the helpers every publish script uses.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export const REPO = 'ChickadeeChat/chickadee-chat';
export const ASSETS_TAG = 'assets';
export const assetsUrl = `https://github.com/${REPO}/releases/download/${ASSETS_TAG}`;

// Prefixed with the running script's name, so each publish script reports as itself.
export function fail(msg) {
  console.error(`${basename(process.argv[1], '.mjs')}: ${msg}`);
  process.exit(1);
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// A freshly written object can briefly 404 at the public edge. Retrying costs a genuine failure ~20s and nothing else.
export async function settled(read) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return await read();
    } catch (err) {
      if (attempt === 5) fail(`${err.message} (after ${attempt} attempts)`);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

const gh = (args, options) => execFileSync('gh', [...args, '-R', REPO], { stdio: 'inherit', ...options });

/** files: [{ name, bytes }]. Uploads them to the assets release (created on first use), then re-reads each anonymously. */
export async function publishAssets(files) {
  try {
    gh(['release', 'view', ASSETS_TAG], { stdio: 'ignore' });
  } catch {
    // A prerelease, because /releases/latest, which electron-updater reads, never returns one.
    gh([
      'release', 'create', ASSETS_TAG, '--prerelease',
      '--title', 'Voice pack and LAME source',
      '--notes', 'Files the app downloads or links. Not an app release.',
    ]);
  }

  const tmp = mkdtempSync(join(tmpdir(), 'assets-'));
  try {
    const paths = files.map(({ name, bytes }) => {
      const path = join(tmp, name);
      writeFileSync(path, bytes);
      return path;
    });
    gh(['release', 'upload', ASSETS_TAG, ...paths, '--clobber']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  for (const { name, bytes } of files) {
    await settled(async () => {
      const res = await fetch(`${assetsUrl}/${name}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`anonymous GET ${name} -> HTTP ${res.status}`);
      if (sha256(Buffer.from(await res.arrayBuffer())) !== sha256(bytes)) throw new Error(`${name} served differs from what was uploaded`);
    });
    console.log(`  verified ${name} (${bytes.length.toLocaleString()} bytes)`);
  }
}
