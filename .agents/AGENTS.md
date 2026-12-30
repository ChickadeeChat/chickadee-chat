# AGENTS.md

Guidance for coding agents in this repository. This file is the always-loaded core. Each area's detail lives in ONE topic doc under `docs/agents/`; the table below says which to read before touching what.

**Chickadee Chat** is a lightweight P2P desktop voice / video / screen-share app for small groups: up to 8 people per room, built to call friends and share a game screen. Windows-first. Rooms are grouped into Spaces shared by invite code. Media is a full WebRTC mesh; a small Bun signaling server only relays handshakes and presence. One high-quality "stage" stream per room plus compressed thumbnails keeps an 8-way video mesh safe. Around the call: Space and room chat, P2P file transfer, a shared folder, a P2P soundboard, and Space Owner / Room Moderator moderation. The UI is the high-contrast "Blaze" design (Deep Amber `#E04F1A` on a midnight-blue Night, a blue-grey Day and a true-black Void for OLED, with Almost Black `#070D0D` ink).

## How to work here

- **Performance comes first.** Users are critical of any cost the app imposes; weigh CPU, memory, re-renders and network in every change.
- **Write less code.** The smallest change that fully does the job is right. Add no options, layers, wrappers or defensive branches nobody asked for; extend an existing helper with a parameter rather than minting a parallel one; delete what a change replaces. Match the surrounding file's naming, structure and idiom.
- **Comments are rare and explain WHY.** Default to none. A comment earns its place only by carrying what the code cannot:
  - a non-obvious constraint or ordering that looks safe to clean up (`// flags before setBounds: resize fires synchronously`)
  - a workaround and its reason (platform bug, upstream quirk, spec limitation)
  - a unit, bound or invariant the type does not express (`// bps, not Mbps`)
  - a deliberate choice that reads as a mistake
  Keep each to one line where possible; edit narration, restatements, banners and commented-out code belong nowhere. A comment needing a paragraph belongs in a topic doc.
- **Changing a mechanism includes hunting what still describes the old one**, in comments and docs alike. Grep for the old mechanism's name and for whatever it replaced. The stale descriptions are rarely beside the edit. `/doc-sync` runs that hunt, plus a check of every name, path and link the docs cite.
- **Docs record current behavior and its durable reason**: the rule, then "because". History belongs in commit messages. Put each fact in the ONE topic doc for its area, extending the existing bullet rather than appending a new one, and state measured numbers only after measuring them.
- **Two tiers: the main session architects, the `executor` subagent builds.** The main session (Opus, medium effort) plans, decides and reviews; decided multi-file implementation, refactors and gate runs go to `executor` (Sonnet) as a six-field brief, and the architect verifies the diff before telling the user. Read `delegation.md` before the first brief.
- **Replies to the user are brief**: what changed and what to check. No em-dashes, no summary tables, no restated diff.

## Commands

```bash
npm install            # root; installs all workspaces, enables .githooks/pre-commit
npm run dev            # signaling server + desktop app (predev frees :8080)
npm run dev:signaling  # server only (ws://localhost:8080)
npm run dev:desktop    # app only
npm run build          # build all workspaces
npm run dist           # Windows installer → apps/desktop/release/
npm run typecheck      # type-check all workspaces
npm test               # vitest in apps/desktop, packages/shared, apps/signaling, apps/report-worker
node scripts/smoke-test.mjs   # signaling protocol test; start a fresh server first
npm run probe:webrtc   # measures real WebRTC encoding (~2.5 min; -- --quick for ~1 min)
npm run bench:encoder  # what a share costs the sharer, per hardware encoder (~2.5 min; -- --quick for 1 round)
```

## Repo layout (npm workspaces)

- `packages/shared/` (`@chickadee/shared`): protocol, settings schema and policies, sanitizers, ICE, endpoints; split by domain and flat-re-exported from `src/index.ts`. Import from `@chickadee/shared`.
- `packages/process-loopback/`: first-party native N-API module, WASAPI per-process loopback for window-share audio. Its prebuilt `.node` and `dist/` are committed.
- `packages/win-tts/` (`@chickadee/win-tts`): first-party native C++/WinRT module, Windows OneCore speech synthesis for chat read-aloud. Prebuilt and committed like process-loopback.
- `packages/win-keyhook/` (`@chickadee/win-keyhook`): first-party native N-API module, the listen-only global keyboard hook for keybinds; prebuilt and committed like process-loopback.
- `apps/signaling/` (`@chickadee/signaling`): the Bun + ws server; in-memory, single process. `src/server.ts` exports `startSignalingServer()`; `src/embed.ts` is the subpath the desktop app imports to host one locally. Pure decisions live in `logic.ts`.
- `apps/report-worker/` (`@chickadee/report-worker`): the Cloudflare Worker that receives problem reports; deployed by hand, never by CI.
- `apps/desktop/` (`@chickadee/desktop`): Electron + React. `src/main/` (CommonJS), `src/preload/`, `src/ipc/` (the typed invoke-channel table), `src/renderer/src/` (ESM).
- `scripts/`: the smoke test, the WebRTC probe, the style snapshot, release asset publishing (the voice pack and LAME source), release-notes extraction, the third-party notices, icon generation, `free-port.mjs`, and the G2P lab (`g2p-lab/`, our own pronunciation step for Kitten TTS, scored against a local eSpeak).

## Architecture

- **Main process** owns windows, IPC, disk IO (settings, file saves, the soundboard library and cache, the shared folder), hotkey capture, screen-capture sources and auto-update.
- **Renderer layers**: `hooks/useSignaling.ts` (WebSocket transport, presence, the Local Peer) → `webrtc/peerLink.ts` (one `RTCPeerConnection`, perfect negotiation) → `lib/localCapture.ts` (the mic, camera and share) → `hooks/usePeerMesh.ts` (one link per peer) → `App.tsx`, which orchestrates the shell and delegates to focused hooks (`useSpaces`, `useSpaceSync`, `useStageSlotSync`, `useCustomStatus`, `useVoiceGate`, `useKeybinds`, `useChat` (in the renderless `ChatEngine` leaf), `useSoundboardSync`, …).
- **Decisions are pure, unit-tested functions** (`lib/*.ts`, `webrtc/*Policy.ts`, `apps/signaling/src/logic.ts`, `main/*Logic.ts`); hooks and handlers own only state, refs, timers and IO.
- **Settings**: one per-key store (`lib/settings.ts`), read with `useSetting('key')` in components and `readSetting` elsewhere; persisted by main to `userData`.
- **Module state that renders is a module store** (`createModuleStore` in `lib/moduleStore.ts`): it holds the value, its listeners and its change test (`Object.is` unless the module passes its own), so a write that changes nothing notifies no one; each store module keeps its own exported readers, verbs and reset.

## Invariants every change can trip

- **`signaling.join` is not idempotent**: each call opens a new socket and rebuilds the whole mesh. Key connection effects on the active Space's connection params, never on whole arrays.
- **Every per-peer state peers see is a mirror set on the Local Peer** (`signaling.setMirror`, from the module that owns the value), described once in `PEER_MIRRORS`. Nothing else tells a new socket our state. See `protocol.md`.
- **A `userId` is an identity public key, and every join proves it** by signing the server's challenge; all authority keys on `userId`. See `moderation.md`.
- **Presence and our own transmit state are read by slice**: `usePresence(select)`/`useTransmitting()` in render, `readPresence()`/`readTransmitting()` in handlers; nothing copies either into React state or a ref, because both change on every VAD edge.
- **The current room has one copy** (`lib/currentRoom.ts`): `useCurrentRoom()` in render, `readCurrentRoom()` elsewhere, moved only by its `joinRoom`/`leaveRoom`/`clickRoom`; `createRoom`/`deleteRoom` in `lib/rooms.ts` enter and leave through them. Every join reads it and the wire and local capture follow it, so a second copy is what goes stale.
- **One shared `AudioContext`, never closed; everything heard locally goes through `getMasterBus()`.** See `media.md`.
- **Audio-decision loops use `setInterval`, never `requestAnimationFrame`**, which stalls while minimized.
- **Nothing animates continuously**; animate only `transform`/`opacity`; no `backdrop-filter`. See `ui.md`.
- **No scrollbars and no scroll cue: a scroller sits in a `.scroll-host`**. See `ui.md`.
- **A write that must do more than persist is a setting effect** (`onSettingChange`), never a handler beside one control, so Reset, Import and every other writer get it. See `settings.md`.
- **Every IPC channel (invoke, event, send) is declared in `apps/desktop/src/ipc/channels.ts`**, and main and preload reach it only through their typed wrappers.
- **Anything from the wire is validated once, at parse: `parseServerMessage` before it renders, `parseClientMessage` before a server handler sees it**, and a settings backup at Import: a Space may point at ANY signaling server, and a client may send anything.

## Editing this repo

- **An escape sequence in a file write can corrupt silently.** A rewrite once turned a `\u0000-\u001f` regex range into literal control bytes and neither typecheck nor tests noticed. When rewriting a file with regex escapes, splice the line in verbatim from `git show HEAD:<file>` or build it with `String.fromCharCode`, then read the bytes back.
- **Line endings are LF everywhere** (`.gitattributes`: `* text=auto eol=lf`).
- **Prose joins clauses with a colon, semicolon, comma or parentheses** in code, comments, docs, UI copy and the CHANGELOG, so the repo holds no em-dash (U+2014) outside the verbatim third-party notices in `apps/desktop/resources/licenses/`; UI copy joins a label and its detail with ` · `.
- **There is no linter**: `npm run typecheck` + `npm test` are the whole gate. `react-hooks/exhaustive-deps` was trialled and rejected: it cannot see through member expressions in dependency arrays, and its suggested fixes reintroduce known bugs (identity-keyed effects, stale refs in cleanups). The `eslint-disable-next-line react-hooks/exhaustive-deps` comments stay as markers of deliberately partial dependency arrays.

## Verification

- **The gate is `npm run typecheck` + `npm test`**, plus `node scripts/smoke-test.mjs` against a freshly started server when the signaling protocol changed. Run those, then stop. The pre-commit hook runs the same gate on every commit and refuses a tree with unstaged or untracked changes.
- **The user drives the app.** Do not launch, screenshot or click through it to verify your own change unless asked: it opens on their real desktop and synthetic input takes over their mouse and keyboard. Hand off instead, in a few specific lines: where to look (the exact setting, room, panel or menu), what should happen, and the one thing that would mean it regressed. A change with no visible surface needs no hand-off.
- **Exceptions, in order**: the user asked; a headless harness answers the exact question cheaply (a `--dump-dom` computed-style read; `npm run probe:webrtc` for encoding); or a reported bug that reading the code cannot reproduce. Say what you are about to do first. If you drive the app, kill leftover `electron.exe` processes, and revert and clean up dev `userData` (`%TEMP%/chickadee-dev-<slot>/`).
- **Report only what you ran.** "Typecheck and tests pass; I haven't run the app" is a complete answer.
- **Prove a mechanical change mechanically, and write the check FIRST.** For an invariant like "only comments change" or "behavior is identical", build the cheap oracle before the first edit and run it per batch; the suite has passed over silently broken regexes and transposed union members. For comments-only changes: parse HEAD and working copies with `parseAst(src, { lang: 'ts' })` from `rolldown/parseAst` (TypeScript 7 has no JS compiler API; the AST drops comments but keeps type-only code and each literal's raw text), strip CR from both, and require identical `JSON.stringify` output once `start`/`end` are dropped.
- **Measure numbers before writing them** in a commit message, PR body or report.

## Topic docs

Read the matching doc before planning or editing in its area. Claude Code also loads a path-scoped pointer from `.claude/rules/` when a matching file is touched.

| Before touching… | read |
| --- | --- |
| a signaling message, a per-peer mirror, the Local Peer, a Space relay | [docs/agents/protocol.md](../docs/agents/protocol.md) |
| owner/moderator authority, identity keys, bans and locks, sticky Space state, room governance | [docs/agents/moderation.md](../docs/agents/moderation.md) |
| a setting, the settings store, reset, export/import, a migration | [docs/agents/settings.md](../docs/agents/settings.md) |
| Spaces and rooms, connecting, join/leave announcements, avatar/accent/status, the sidebar | [docs/agents/spaces.md](../docs/agents/spaces.md) |
| WebRTC links, video encoding, the stage, screen capture, audio, per-peer volume, the mic gate | [docs/agents/media.md](../docs/agents/media.md) |
| chat, reactions, chat images, chat history, text-to-speech | [docs/agents/chat.md](../docs/agents/chat.md) |
| sending or receiving files, transfer limits, the shared folder | [docs/agents/file-sharing.md](../docs/agents/file-sharing.md) |
| the soundboard | [docs/agents/soundboard.md](../docs/agents/soundboard.md) |
| keybinds, global hotkeys, MIDI | [docs/agents/bindings.md](../docs/agents/bindings.md) |
| components, CSS and tokens, menus, color pickers, motion, particles, cues and toasts | [docs/agents/ui.md](../docs/agents/ui.md) |
| main process, preload, IPC, window size and side panels, packaging, auto-update, releases | [docs/agents/electron-shell.md](../docs/agents/electron-shell.md) |
| signaling deployment, failover, the embedded server, ICE, server hardening and bounds | [docs/agents/deployment.md](../docs/agents/deployment.md) |
| the local log, crash dumps, problem reports, the report Worker, the server's stats line | [docs/agents/diagnostics.md](../docs/agents/diagnostics.md) |
| tests, vitest config, the smoke test, CI, the pre-commit hook | [docs/agents/testing.md](../docs/agents/testing.md) |
| briefing the executor subagent, the architect/executor split, the session model and effort | [docs/agents/delegation.md](../docs/agents/delegation.md) |

## Agent skills

- **Issue tracker**: GitHub issues on `ChickadeeChat/chickadee-chat` via the `gh` CLI. See `docs/agents/issue-tracker.md`.
- **Triage labels**: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.
- **Domain docs**: `CONTEXT.md` (the glossary: Space, Room, Peer, peer mirror, mirror scope, stage, setting) and `docs/adr/` (created lazily). See `docs/agents/domain.md`.

## Constraints and scope

- **Per-room cap 8; signaling is in-memory, single-process, with no accounts or persistence.** Windows-first (per-process and system audio loopback); other platforms fall back to video-only screen share.
- **Not built**: code signing (installers get a SmartScreen warning), macOS/Linux builds, and invite-to-room (it needs a presence channel beyond one live Space).
- **Per-Space notification overrides were closed, not deferred**: the app is live in ONE Space at a time, so every cue and toast is already scoped to it. `notify()` leaves a resolver slot for the day that changes.
