# Diagnostics

The local log, crash dumps, problem reports and the report Worker, plus the signaling server's hourly stats line. The rule under all of it: **nothing leaves a user's machine except a report the user reviewed and sent**, because the app is pure P2P with no accounts and the repo is public.

## Local log

- **`main/diagnostics.ts` tees console, it does not replace it**: main wraps its own `console.info/warn/error`, and the renderer's `lib/logForward.ts` wraps the renderer's and forwards over the `chickadee:log` send channel, so existing call sites log to disk unchanged. `console.log`/`debug` stay out of the file: they are dev chatter. A new event worth keeping is a `console.info` with the file's `[prefix]`.
- **The renderer batches**: info lines flush after 1 s, warn/error at once (carrying the queue), and `pagehide` flushes, so a hot path never pays one IPC per line. Main validates each batch (`parseRendererLines`: strings only, 200 lines, 4096 chars each), since a renderer may send anything.
- **One append `WriteStream` at `<userData>/logs/chickadee.log`, rotated at 1 MiB to `chickadee.1.log`** (two files at most). The rename waits for the old stream to close because Windows cannot rename an open file; lines written meanwhile are held and replayed. `will-quit` ends the stream best-effort (it cannot await), so the last lines before a quit may not land.
- **`startDiagnostics()` runs at module load, right after `loadSettings()`**, before `app.whenReady()`, so `crashReporter` and the tee see startup. `uncaughtExceptionMonitor` observes without changing exit behavior; an `uncaughtException` listener would suppress Electron's default handling.
- **Log events name nothing personal**: peers by their ephemeral peer id, endpoints by index (`failover to endpoint 1/2`), rooms by a hash (`[room] joined <fnv1a of spaceId:roomId>`, since a room id is its name's slug). The hash is the same on every peer, so two reports about one call can be matched by hand. Never log a URL, a Space or room name, a display name, chat text or a key.

## Crash dumps

- **`crashReporter.start({ uploadToServer: false })`**: Crashpad writes minidumps under `app.getPath('crashDumps')` and nothing uploads them. Each launch prunes them to the newest 3 (`DUMPS_KEPT`).
- **The crash toast fires once per new dump**: `<userData>/logs/crash-seen` holds the mtime of the dump last announced; a newer dump shows "Chickadee closed unexpectedly · Report" on launch. Ignoring it keeps the dump for a later manual report.
- **A report carries the newest dump gzipped, as `crash.dmp.gz`** (`compressDump`, async on the thread pool): a minidump is mostly empty memory: the two main-process dumps measured were 33.18 MiB raw, far over the dump cap, and 0.18 MiB gzipped (116 ms). A dump still over the cap once gzipped is left out. `gzip -d` (Git Bash) restores it.
- **Symbolicating**: Electron's symbols are on its symbol server (`https://symbols.electronjs.org`); `packages/process-loopback` ships no PDB, so frames inside it show as offsets only.

## Problem reports

- **Main builds the bundle, the renderer only holds the draft**: `report-preview` and `report-send` share `buildBundle`. Show files writes exactly that bundle to `<temp>/chickadee-report/` and opens it, so what the user inspects is what Send uploads (rebuilt, so a few newer log lines may ride along). `hasLog`/`hasCrash` mean the part is actually present (an empty log or an over-cap dump is omitted), because the Worker refuses a manifest that disagrees with its parts.
- **Every secret in settings is scrubbed from the log and the settings snapshot** (`scrubText` over `settingsSecrets` plus the env join secret and TURN credentials): exact matches longest first, the home dir to `~`, IP literals to `<ip>`. A Space id is one of them, because it is an invite code's first half and spells the Space's name. Secrets under 6 chars are skipped, since they would hit ordinary words. The GPU field and the user's own description and contact are not scrubbed: the user reviewed them, and the IPv4 rule would eat a 4-part driver version.
- **The settings snapshot is `diagnosticSettings()`, read from `SETTING_REPORT_POLICY`**, a total map beside the export policy, so no setting reaches a report undecided. Each key is `include`, `count` (anything naming other users or holding authored content: the report holds only its size) or `omit` (identity, paths, and machine or session state); Spaces are a summary (how many, how many on a custom server, how many with backup servers). It is its own map, not the export's, because the two questions differ: `hardwareAcceleration` stays out of a backup and explains a GPU crash.
- **Chat text and `chat-history.json` are never read into a report.**
- **The report URL is main-only** (`reportUrl()` in `main/config.ts`, `CHICKADEE_REPORT_URL` overrides): packaged builds default to `https://chickadee-report-worker.chickadee-chat.workers.dev`, dev to empty (Send says it is not configured), so a test report never lands in the real inbox by accident. Renaming the Worker or the account's workers.dev subdomain strands every installed version on the old URL.

## Report Worker (`apps/report-worker`)

- **A Cloudflare Worker, deployed by hand** (`npm run deploy --workspace @chickadee/report-worker`, which runs a pinned `npx wrangler`). wrangler is not a dependency: it would pull the workerd binary into every `npm install`. It imports `@chickadee/shared/report`, not the barrel, because the barrel needs DOM types (`src/shared-dom.d.ts` stubs the two that leak through).
- **Abuse control is proportionate, not authenticated**: any key built into a public client is public. Content-Length is capped before reading (`REPORT_LIMITS.totalBytes`), a Rate Limiting binding allows 3 per IP per 60 s (the binding's periods are 10 or 60 s only), each part is size-capped, and `parseReportManifest` rebuilds the manifest from known fields. If it is flooded, rotate the URL.
- **Reports land somewhere private**: bundles in the R2 bucket `chickadee-reports`, EU jurisdiction (so the binding carries `"jurisdiction": "eu"`; without it the Worker addresses a default-namespace bucket of the same name, which does not exist) (never `chickadee-chat-updater`, which is public through r2.dev), with a 90-day lifecycle rule; an issue in the private repo `AshesX/chickadee-reports` labelled `needs-triage` (+ `crash`). Every user string in the issue sits in a fenced block one backtick longer than any run inside it, so nothing renders as markdown, a link or a mention. A failed issue still returns the id: the bundle is stored.
- **`GITHUB_TOKEN` is a Worker secret** (fine-grained, Issues read/write on the reports repo only); unset, the Worker stores bundles and files nothing, which is how `wrangler dev` runs.
- **Pulling a bundle**: `npx wrangler@<pinned> r2 object get chickadee-reports/reports/<id>/chickadee.log --remote --jurisdiction eu --file <out>` (same for `manifest.json`, `settings.json`, `crash.dmp.gz`).

## Signaling stats

- **One `[stats] 1h …` stdout line per hour** (`apps/signaling/src/stats.ts`): joins, room joins, relinks relayed, rejects by reason, connections now and peak. Read it in the Northflank and Render logs; there is no HTTP route, so it adds no surface. `startStatsLog()` is called only from `src/index.ts`, so the desktop app's embedded server never prints.
