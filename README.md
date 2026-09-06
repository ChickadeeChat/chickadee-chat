# Chickadee Chat

Lightweight peer-to-peer desktop **voice / video / screen-share** app — a "Discord Lite" for small groups of **up to 8 people per room**. Built for calling friends and sharing a game screen: no accounts, no media server — audio and video flow directly between peers over WebRTC. **Windows-first.**

Electron + React + TypeScript, with a minimal Bun WebSocket signaling server that only brokers the handshake.

> Architecture, conventions, and detailed project status live in [CLAUDE.md](CLAUDE.md).

## Features

### Calls & video

- **Full-mesh P2P media** — every peer connects directly to every other peer (up to 8 per room); the signaling server never touches media.
- **Hybrid rooms** — every room carries voice, cameras, and screen share; flow between them without switching rooms.
- **Stage spotlight** — one high-quality "stage" stream per room (a spotlighted screen *or* camera) while other cameras stay compressed thumbnails, so an 8-way call stays smooth on home connections. The layout adapts with it: **Voice Lounge** → **Gallery** → **Theater**.
- **Opt-in viewing & upload budget** — video only streams to people who click **Watch**, and outbound stage bitrate is capped by a configurable upload budget (Settings → Video) so a full room can't saturate your uplink.

### Screen share

- **Game & window audio** — sharing a window captures only that app's own audio (native WASAPI process-loopback), so your friends' voices never echo back through the share; sharing a full screen falls back to whole-system audio.
- **In-app source picker** — window/screen thumbnails with audio, resolution, and framerate options.

### Voice & audio

- **Voice activation or Push-to-Talk**, with global **PTT / mute / deafen hotkeys** (hold or toggle) that work system-wide — in-game and minimized.
- **Noise suppression**, mic volume + boost with a live meter.
- **Per-peer volume (0–200%)** with click-to-silence, "Normalize voices" auto-leveling, deafen, and output-device selection.

### Spaces, rooms & moderation

- **Spaces** group rooms and are shareable by invite code — optionally pointing at your own signaling server with a join secret.
- **Moderation** — a transferable **Space Owner** can kick, ban/unban, and lock rooms or the whole Space; an automatic **Room Moderator** (the longest-present member) covers kicks and room locks while the owner is away. All authority is enforced server-side.
- **Room governance** — the owner manages every room; each member can create one room of their own, validated by the server.

### Chat & file sharing

- **Room chat** with emoji reactions, unread taskbar badges, and desktop notifications — plus optional **text-to-speech read-aloud** with synced per-user voice preferences.
- **P2P file transfer** — send files to any online Space member from the sidebar (hover button or drag-and-drop), including multi-file batches (up to 32) behind a single accept prompt. Transfers stream over a dedicated WebRTC DataChannel: 2 GB+ files at flat memory, live progress cards (rate, cancel, "Show in folder"), and an optional auto-accept trust list that saves straight to Downloads.

### Identity & shell

- **Avatars** (in-app crop tool, synced space-wide), **accent colors**, and manual status (Online / Idle / DND).
- **Frameless lounge UI** — light/dark themes, system tray, compact sidebar-dock mode, drag-resizable sidebar and chat panels, and custom SVG room icons. Settings persist locally.

## Quick start (development)

```bash
npm install     # installs all workspaces
npm run dev     # signaling server (ws://localhost:8080) + desktop app together
```

Other scripts: `npm run dev:desktop`, `npm run dev:signaling`, `npm run build`, `npm run typecheck`, `npm test`.

> **npm 11 note:** dependency install scripts are allow-listed in `package.json` (`allowScripts`), so `npm install` automatically downloads Electron's binary and builds `uiohook-napi`. If you bump either package and the app won't launch, re-approve with `npm approve-scripts <pkg> --allow-scripts-pin`.

## Build for Windows

Produces both a portable single executable and an NSIS installer via [electron-builder](https://www.electron.build/):

```bash
npm run dist                    # from the repo root
# or, from apps/desktop:        npm run dist:win
```

Output:

- `apps/desktop/release/Chickadee Chat-<version>-installer.exe` — classic wizard: pick the install directory, get Start Menu + Desktop shortcuts, includes an uninstaller. Installs per-user by default (no admin/UAC prompt).
- `apps/desktop/release/Chickadee Chat-<version>-portable.exe` — no installer, double-click to run.

Notes:

- **Windows only.** The app relies on Windows-specific features (system-audio loopback for screen share, the global push-to-talk hook).
- Both builds are **unsigned**, so on first launch Windows SmartScreen shows a warning → click **More info → Run anyway**. (Code signing needs a certificate and is not set up.)
- The app icon is generated from `apps/desktop/src/renderer/src/assets/chickadee-logo.svg` into `apps/desktop/resources/icon.ico` (committed to the repo). To regenerate it after changing the logo: `npm run icons --workspace @chickadee/desktop`.

## Releasing & auto-update

The **installer build** (not the portable exe) auto-updates in place via [electron-updater](https://www.electron.build/auto-update), checking GitHub Releases on this repo. To ship a release:

1. Draft the patch notes — `/patch-notes` in Claude Code condenses the commits since the last tag into a new `CHANGELOG.md` section. **Read and edit it**; it is what users see in the update prompt.
2. Bump `version` in `package.json`, `apps/desktop/package.json` and `package-lock.json`, commit as `chore(release): v<version>`, and merge to `main`. `npm test` fails until `CHANGELOG.md` has a section for that version, so a bump can't ship an empty release body.
3. Tag that commit `v<version>` (e.g. `v0.6.4`) and push the tag.
4. `.github/workflows/release.yml` builds both Windows artifacts and publishes them to a GitHub Release with `latest.yml` — the file electron-updater reads to detect a newer version.

`scripts/release-notes.mjs` (the root `predist`/`prerelease` hook) extracts that one CHANGELOG section into `apps/desktop/release-notes.md`, which electron-builder's `releaseInfo.releaseNotesFile` turns into **both** the GitHub release body and `latest.yml`'s `releaseNotes` — so the update prompt can show what the new version contains. The full history is bundled into the app under **About → What's new**.

Installed apps check for updates ~10s after launch and every 4 hours, prompting **"Update available — Download?"** before pulling any bytes; a manual **Check for Updates** button lives in the title-bar → About dialog. Portable-exe users aren't offered auto-update (there's no installed app for it to replace) and should just grab the newer portable `.exe` from Releases by hand.

**The repo must stay public.** electron-updater checks anonymously — it never ships a token — and GitHub 404s those requests against a private repo, which breaks auto-update invisibly for every installed client.

To build a release locally instead of via CI: push the tag **first** (GitHub refuses a non-draft release whose tag doesn't exist yet), then `npm run release` (needs a `GH_TOKEN` env var with repo write access), then `node scripts/reconcile-release.mjs v<version>` — electron-builder can leave the release as a draft, or split one tag's upload across two release objects, and either makes it invisible to electron-updater.

## Connecting to a signaling server

> **Just want to run your own server without a development setup?** Follow the
> [step-by-step self-hosting guide](docs/self-hosting-signaling-server.md) — aimed at end users,
> no coding or Git required.

The desktop app needs a signaling server to broker the WebRTC handshake (it never relays media):

- **Packaged `.exe`** connects to the hosted server `wss://chickadee-signaling.onrender.com` by default.
- **Dev** (`npm run dev`) uses a local server at `ws://localhost:8080`.

To use a different server, override the URL with **either**:

- a system environment variable: `CHICKADEE_SIGNALING_URL=wss://your-host`, **or**
- a `.env` file placed **next to the `.exe`** (the portable build also searches parent dirs):

  ```env
  CHICKADEE_SIGNALING_URL=wss://your-host
  # optional TURN for symmetric-NAT / internet play (see below)
  CHICKADEE_TURN_URL=turns:your-turn-host:5349
  CHICKADEE_TURN_USERNAME=user
  CHICKADEE_TURN_CREDENTIAL=pass
  ```

Individual Spaces can also point at their own server (URL + join secret) from inside the app, in the Space's settings.

To self-host, deploy from `apps/signaling/` (a `Dockerfile` is provided — build from the repo root; runs on Bun). See [.env.example](.env.example) for all supported keys.

### Security & access model

The signaling server only brokers the WebRTC handshake and presence — it never sees media. By design it is **open**: any client that knows a `spaceId` (which is generated locally and is **not a secret**) can join that space's rooms. For casual use among friends this is fine; for a private deployment, lock it down with these **server-side** env vars:

- `CHICKADEE_JOIN_SECRET` — require every client to present a matching shared secret in its `join` (clients read it from the same `.env` / `CHICKADEE_JOIN_SECRET`). Mismatches are rejected.
- `CHICKADEE_ALLOWED_ORIGINS` — comma-separated `Origin` allowlist (the desktop client sends none, so an empty value allows all).

The server also caps inbound frame size, rate-limits per connection, and validates/clamps all client-supplied fields (names, avatars, room lists, file-offer metadata, and so on). Moderation authority (kicks, bans, locks) is checked server-side too. These mitigations reduce abuse but are **not** end-to-end encryption or authentication — treat a public signaling deployment accordingly.

### Play over the internet

Mesh P2P connects peers directly. Most home networks traverse with STUN alone (two independent STUN providers are always configured), but a pair where both sides sit behind **symmetric NAT** needs a **TURN relay** to forward media. The app ships no TURN by default (the old free public fallback was defunct and only slowed connections) — if you need relay coverage, run your own TURN (e.g. [coturn](https://github.com/coturn/coturn)) and set the `CHICKADEE_TURN_*` variables above.

## Testing

- **Unit tests** — `npm test` runs the Vitest suites in every workspace, covering the pure logic: WebRTC mesh and encoding decisions, signaling arbitration and moderation authority, sanitizers, settings migrations, file-transfer flow control, and more.
- **Signaling smoke test** — `node scripts/smoke-test.mjs` exercises the live protocol end-to-end (start the server first; the moderation phases expect a freshly-started server).
- **Manual media check** — WebRTC audio/video can't be verified headlessly. Run two app instances in the same room, with headphones so speakers don't feed back into microphones.
