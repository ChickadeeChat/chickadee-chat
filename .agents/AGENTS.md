# AGENTS.md

Guidance for coding agents working in this repository. This file is the always-loaded core; each area's detail lives in one topic doc under [docs/agents/](../docs/agents/), and the table below says when to read which.

**Chickadee Chat** is a lightweight P2P desktop **voice / video / screen-share** app — "Discord Lite" — for small groups of **up to 8 users per room** (one unified "hybrid" room type: audio + optional golden-ratio video). Built to call friends and share a game screen. **Windows-first.** The media core, the high-contrast "Blaze" UI (Almost Black `#070D0D` + Blaze Orange `#FF6700`), and a packaged Windows build are all complete; the renderer's large files have been decomposed and a `vitest` unit-test net guards the pure logic.

## Performance & code philosophy

Performance is a primary consideration in every change — the app's users are critical of any performance demands it imposes. Keep things DRY (Don't Repeat Yourself) and adhere to an ultra-lean, clean code philosophy.
**Write less code.** The smallest change that fully does the job is the right one. Don't add options, abstraction layers, wrapper functions or defensive branches nobody asked for; don't mint a parallel helper when an existing one can take a parameter; delete what a change replaces instead of leaving it behind a flag or commented out. Match the surrounding file's naming, structure and idiom rather than introducing your own.
**Comments are rare, and they explain WHY.** The default is none — the code already says what it does, and a comment restating it is noise that goes stale the first time the line changes. A comment has to carry something the code cannot:
- a non-obvious constraint or ordering that looks safe to "clean up" but isn't (`// flags before setBounds — resize fires synchronously`)
- a workaround, with the reason it exists (platform bug, upstream quirk, spec limitation)
- a unit, bound or invariant the type doesn't express (`// bps, not Mbps`)
- a deliberate choice that reads as a mistake, so the next reader doesn't "fix" it
Never write: restatements of the next line, banner/divider comments, JSDoc on self-evident functions, narration of the edit itself ("now also handles X", "added for the new feature" — that belongs in the commit message), or commented-out code. One line beats three; if a comment needs a paragraph, it belongs in this file instead.
**A comment that describes changed behavior is worse than no comment.** The ones that will mislead the next reader are rarely beside your edit — they are somewhere else, still describing the thing you replaced. So changing a mechanism includes hunting them: grep for the old mechanism's name, and for whatever it replaced, then fix or delete whatever still describes it. Every stale comment found in this repo has had that shape, and none of them sat near the change that invalidated it — which is exactly why they survived: a `speaking` prop still "driving the ripple" that was deleted *for performance*, a hook arguing at length for `setInterval` over rAF and then describing "the single rAF loop" forty lines below, a handler warning about a future in which chat gains linkification that had already shipped.
**Long-form rationale lives in CLAUDE.md / AGENTS.md, not in the source.** That is what keeps the code lean while the *why* survives. Same discipline applies to these docs: extend the existing bullet rather than appending a new one per change, and record the durable reason, never a changelog of what was just done.
**Prose in chat is not a deliverable either.** Report what changed and what to check, briefly. The user prefers concise descriptions and never to use em-dashes. No summary tables, no restating the diff, no recap of reasoning the user already agreed to.

## Current state

- **Full-mesh P2P media:** mesh audio, video, and screen share (≤8 peers/room) with Windows game-audio capture — per-process WASAPI loopback for a shared window (a native module; excludes Chickadee's own voice mix by construction, no echo), whole-system loopback fallback for a full-display share. Configurable signaling URL + STUN/TURN, auto-reconnect + ICE restart.
**Not yet built / deferred:** code-signing (users get a SmartScreen warning on the installer — the downloaded update installer too), macOS/Linux builds, and friends "invite to room" (needs a presence channel beyond the in-room model). That same presence channel is the precondition for **per-Space notification overrides**, which were considered and closed rather than built: the app is live in ONE Space at a time (one persistent socket, and `signaling.join` reconnects on a switch), so every cue and toast is already scoped to the room you are in, and a per-Space override could only ever apply to the Space you are currently in — the global toggle with extra steps. The premise was Discord's many-servers-live model, which does not hold here. `notify()`'s kind gate leaves a ~4-line resolver slot (`activeSpaceId` → override → global) for the day the app becomes live across Spaces.

## Tech stack

- **Electron 42** (Chromium 148, via electron-vite) — desktop shell, main/preload/renderer split
- **React + TypeScript** — renderer UI
- **WebRTC** — full-mesh P2P media (no SFU). Up to 8 peers = ≤7 connections each; mesh stays safe via asymmetric encoding (one high-quality stage stream + compressed thumbnails), not simulcast
- **Bun + ws** — minimal WebSocket signaling server (brokers the handshake only; never touches media)

## Repo layout (npm workspaces)

```
packages/shared/      @chickadee/shared — protocol + shared types, split by domain (capacity / sanitize /
                      protocol / settings / ice / signalingEndpoints), flat-re-exported from src/index.ts
                      (ESM, type-only on the desktop side) — keep importing from '@chickadee/shared'
packages/process-loopback/  @chickadee/process-loopback — first-party native N-API module (Windows-only):
                      WASAPI per-process loopback audio capture + window-handle-to-PID resolution, used by
                      main/screenShare.ts so a shared window's audio can't include Chickadee's own voice
                      mix. Prebuilt via `prebuildify --napi`; the prebuilt binary + compiled dist/ are
                      committed (no registry download to fall back on — see .gitignore)
apps/signaling/       @chickadee/signaling — ws server (bun, in-memory rooms, 8-cap + stage-spotlight
                      arbitration). src/index.ts is a stable entry over config / state / handlers/* /
                      server, with pure decisions in logic.ts (unit-tested). src/server.ts exports
                      startSignalingServer() and src/embed.ts is the subpath the desktop app imports to
                      host one locally — see "The signaling server is embeddable"
apps/desktop/         @chickadee/desktop — Electron + React (CommonJS main/preload, ESM renderer)
scripts/smoke-test.mjs        automated signaling-protocol test
scripts/generate-icons.mjs    regenerates the app icon (resources/icon.ico) from the logo SVG
scripts/free-port.mjs         kills whatever is LISTENING on a port (runs as predev to free :8080)
scripts/webrtc-probe/         measures what Chromium really does with our encoding config (see Commands)
scripts/publish-r2.mjs        uploads a built release to the Cloudflare R2 bucket electron-updater
                              reads, then verifies the feed anonymously (run by `npm run release`,
                              which release.yml invokes)
scripts/release-notes.mjs     extracts CHANGELOG.md's section for the current version into
                              apps/desktop/release-notes.md (root predist), which electron-builder
                              embeds in latest.yml as the notes the update prompt shows
```

## Commands

```bash
npm install            # root; installs all workspaces
npm run dev            # signaling server + desktop app together (predev frees :8080 first)
npm run dev:signaling  # server only (ws://localhost:8080)
npm run dev:desktop    # app only
npm run build          # build all workspaces
npm run dist           # build the Windows installer → apps/desktop/release/
npm run typecheck      # type-check all workspaces
npm test               # vitest unit tests (pure logic; runs in apps/desktop, packages/shared, apps/signaling)
node scripts/smoke-test.mjs   # protocol test — start the server first
npm run probe:webrtc   # WebRTC encoding probe (~2.5 min; add -- --quick for ~1 min)
```

## Agent skills

Issues and specs live as **GitHub issues** on `AshesX/chickadee-chat`, driven through the `gh` CLI. See `docs/agents/issue-tracker.md`.
The five canonical roles, each label string equal to its name (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.
Single-context: one `CONTEXT.md` + `docs/adr/` at the repo root. `CONTEXT.md` exists and holds the domain glossary (Space, Room, Peer, peer mirror, mirror scope, stage, setting); `docs/adr/` does not yet, and is created lazily. See `docs/agents/domain.md`.

## Architecture

**Full mesh:** every peer holds a direct `RTCPeerConnection` to every other peer. The signaling server only relays SDP/ICE and presence; once connected, media flows directly P2P.
**Renderer** (each layer builds on the one below):
- `App.tsx` orchestrates the 3-zone shell and delegates to focused hooks:
  - `useKeybinds` (one binding registry, one dispatch, see Bindings), `useVoiceGate` (the one owner of whether the mic is open, see Voice gate), `useSfxEvents` (cue decisions pure in `lib/sfxTriggers.ts`, unit-tested — those decide WHICH cue an edge implies, never whether it plays; don't give them the enabled flags back or the gate lives in two places), `useTraySync`, `useSpacePresence` (friends list), `useVoiceActivation` (VAD gate), `useMediaDevices`, `useRoomChat` (+ `lib/accelerator.ts` for keybind labels).

## Topic docs

Read the matching doc before planning or editing work in its area. Each is the single source for that area.

| Before touching... | read |
| --- | --- |
| adding or changing a signaling message, a per-peer mirror, the Local Peer, or a Space relay | [docs/agents/protocol.md](../docs/agents/protocol.md) |
| owner/moderator authority, identity tokens, bans and locks, sticky Space state, room governance | [docs/agents/moderation.md](../docs/agents/moderation.md) |
| adding a setting, the settings store, reset, export/import, a settings migration | [docs/agents/settings.md](../docs/agents/settings.md) |
| Spaces and rooms, connecting and reconnecting, join/leave announcements, avatar/accent/custom status, the sidebar | [docs/agents/spaces.md](../docs/agents/spaces.md) |
| WebRTC links, video encoding, the stage, screen capture, the audio graph, per-peer volume, the mic gate | [docs/agents/media.md](../docs/agents/media.md) |
| chat messages, reactions, chat images, chat history, text-to-speech | [docs/agents/chat.md](../docs/agents/chat.md) |
| sending files, receiving and saving them, transfer limits, the shared folder | [docs/agents/file-sharing.md](../docs/agents/file-sharing.md) |
| anything soundboard: clips, ingest, groups, sharing, sync, tiles, triggering, playback | [docs/agents/soundboard.md](../docs/agents/soundboard.md) |
| keybinds, global hotkeys, MIDI, binding conflicts | [docs/agents/bindings.md](../docs/agents/bindings.md) |
| components, CSS and design tokens, menus, color pickers, motion, floating particles, cues and toasts | [docs/agents/ui.md](../docs/agents/ui.md) |
| the main process, preload, IPC channels, window size and side panels, packaging, install/uninstall, auto-update, releases | [docs/agents/electron-shell.md](../docs/agents/electron-shell.md) |
| the signaling server deployment, failover endpoints, the embedded local server, ICE/TURN, server hardening and resource bounds | [docs/agents/deployment.md](../docs/agents/deployment.md) |
| writing or changing tests, vitest config, the smoke test, CI | [docs/agents/testing.md](../docs/agents/testing.md) |

## Editing this repo

- **An escape sequence in a file write can corrupt silently.** Rewriting `sanitize.ts` turned the `\u0000-\u001f` range in its filename regex into literal control bytes — twice — which quietly stopped control characters being stripped from a Save-dialog filename, and neither typecheck nor the tests noticed. When rewriting a file that contains regex escapes, splice the affected line in verbatim from `git show HEAD:<file>` or build it with `String.fromCharCode`, then read the bytes back and confirm.
- **Line endings are LF everywhere, pinned by `.gitattributes` (`* text=auto eol=lf`).** Write LF and don't re-introduce CRLF. Worth knowing why the file exists: the blobs were always LF (`core.autocrlf=true` normalized on commit), but the WORKING TREE had drifted to 183-of-330 files carrying CRLF, because checkout wrote CRLF and every tool that later rewrote a file wrote LF. `git diff` never showed it — which is why it survived — but it broke any check comparing `git show` output against a working file.
- **There is no linter** — no `.eslintrc*`, no `eslint.config.*`, no `eslint` dependency anywhere; `npm run typecheck` + `npm test` are the entire gate. The `eslint-disable-next-line react-hooks/exhaustive-deps` comments therefore suppress nothing today, and are kept anyway because each marks a deliberately partial dependency array (the identity-vs-signature rule above) — worth knowing whether or not a linter is watching. **Adopting `react-hooks/exhaustive-deps` was trialled and rejected on evidence.** Scoped to the renderer it reports 39 findings, and the rule is WRONG about nearly all of them. 28 are it being unable to see through a member expression in a dependency array: `}, [micButtonOn, signaling.status, signaling.send])` already depends on the precise stable members, which is *more* correct than the whole-`signaling` dependency the rule demands, and satisfying it means ~30 mechanical destructurings with zero runtime effect. Of the remainder its suggested fixes are outright regressions — adding `startNextRequests` to useSoundboardSync's planning effect recreates the identity-keying starvation bug described above, and hoisting `linksRef.current` out of an unmount cleanup would close a stale empty set instead of the live links. Adopting it would put standing pressure, on agents especially, to "fix" findings whose fixes are bugs. The only genuinely additive findings were six stable `set*Error` setters missing from deps in usePeerMesh, which are harmless either way. The trial run paid for itself once: it caught a plain function named `useHostedUrl` (a `use`-prefixed non-hook, since renamed) and four directives that genuinely suppressed nothing (removed).

## Verification policy: the user drives the app

- **The standard gate is `npm run typecheck` + `npm test`** (plus `node scripts/smoke-test.mjs` against a freshly-started server when the signaling protocol changed). Run those, then stop.
- **Do not launch, screenshot, or click through the app to verify your own change unless the user asks for it.** The window opens on the user's real desktop and synthetic input takes over their mouse and keyboard; the loop is slow, spends heavily on screenshots, and they are faster at eyeballing a UI change than at supervising an agent doing it. Assume they will check it themselves.
- **Hand off instead — a few lines, specific.** Name where to look (the exact setting, room, panel or menu), what should happen, and the one thing that would mean it regressed. Skip it entirely when the change has no visible surface; a pure refactor needs no checklist.
- **Exceptions, in order of preference:** the user asked; a headless harness answers the exact question cheaply and precisely (a `--dump-dom` computed-style read for "does this animate?" beats any screenshot; `npm run probe:webrtc` is the standing one for media-encoding questions — real bitrates, stereo survival, and which side's SDP binds our encoder, none of which a unit test can reach); or a reported bug you cannot reproduce by reading the code, where reasoning has genuinely stalled. Say what you're about to do before doing it.
- **If you do drive the app, clean up after it:** kill leftover `electron.exe` processes (stopping the background task does not), revert dev `userData` edits (`%TEMP%/chickadee-dev-<slot>/`), and delete anything you dropped in there.
- **Report only what you actually ran.** "Typecheck and tests pass; I haven't run the app" is a complete answer — never describe a UI as verified when it was only reasoned about.
- **Prove a mechanical change mechanically, and write the check FIRST.** When a change carries an invariant — "only comments change", "only formatting", "behavior is identical" — build the cheap check that proves it before touching the first file, then run it per batch. The suite is not a substitute: typecheck and all 1124 tests passed on a `sanitize.ts` whose filename regex had silently lost its `\u0000-\u001f` control-character range, and on a `protocol.ts` with two union members transposed. For a comments-only change the oracle is ~30 lines — strip comments from the HEAD and working copies of every changed file and require byte-identical output — with two traps worth inheriting: use `ts.createPrinter({ removeComments: true })` over `ts.createSourceFile`, **never** `transpileModule` (it erases type declarations, so a type-only file like protocol.ts compares equal no matter what you did to it), and strip CR from both sides first (the printer preserves a raw carriage return inside JSX text, which makes every `.tsx` read as changed). Tests cover what someone thought to test; an invariant check covers the whole diff.
- **Never write a number you haven't just measured.** Line counts, file counts, percentages and timings in a commit message, PR body or report come from a command run first, in that order — measure, then write. Two commits in the comment sweep had to be amended because the message was drafted from an estimate that turned out ~3x high.

## Constraints

Per-room cap is a unified **8** (hybrid rooms); the golden-ratio media model — one high-quality stage stream + compressed thumbnails, bounded by the per-user upload budget — is what keeps an 8-way video mesh safe. Signaling is in-memory, single-process, no auth/persistence. Windows-first (system-audio loopback); other platforms fall back to video-only screen share.
