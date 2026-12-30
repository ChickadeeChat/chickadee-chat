# Chickadee Chat

A lightweight peer-to-peer chat app for friends.

Voice, video, screen share, text chat and file sharing for small groups, **up to 8 people per room**. It's built for calling friends and sharing a game screen. There are no accounts and no media server: audio, video and files flow directly between peers over WebRTC. **Windows-first.**

Electron + React + TypeScript, plus a minimal Bun WebSocket signaling server that only relays handshakes and presence.

**New here?** [chickadeechat.github.io](https://chickadeechat.github.io/) has the download and a three-step setup, and it's the page to send your friends.

**Download** the Windows installer from the [latest release](https://github.com/ChickadeeChat/chickadee-chat/releases/latest). It is unsigned, so SmartScreen asks first: **More info → Run anyway**.

> Architecture and conventions live in [.agents/AGENTS.md](.agents/AGENTS.md), with each area in [docs/agents/](docs/agents/).

## Features

### Calls & video

- **Full-mesh P2P media**: every peer connects directly to every other peer in the room. The signaling server never touches media.
- **Hybrid rooms**: every room carries voice, cameras and screen share, so you never switch rooms to start a stream. Rooms can be capped below 8.
- **Stage spotlight**: one high-quality "stage" stream per room (a screen or a spotlighted camera), while other cameras stay compressed thumbnails, so an 8-way call stays smooth on home connections. The layout follows it: **Theater** while someone holds the stage, otherwise the **Voice Lounge** or **Gallery** grid. Fill screen with F / F11.
- **Opt-in viewing and an upload budget**: video streams only to people who click **Watch**, and outbound bitrate is capped by a configurable upload budget (Settings → Video, or the control bar's Video menu), so a full room can't saturate your uplink.
- **Self-healing links**: a stalled connection is detected from its stats and restarted for just that pair of peers, with a health indicator on the tile.

### Screen share

- **Game and window audio**: sharing a window captures only that app's own audio (native WASAPI per-process loopback), so friends' voices never echo back through the share. Sharing a full screen falls back to whole-system audio.
- **In-app source picker** with screen and window thumbnails and a system/game-audio toggle. Resolution and framerate are set in the control bar's Video menu or Settings → Video.

### Voice & audio

- **Voice activation or push-to-talk**, with global **push-to-talk / mute / deafen hotkeys** (hold or toggle) that work system-wide, in-game and minimized.
- **Noise suppression, echo cancellation and auto gain**, voice-quality presets, mic volume with boost up to 200%, and mic and speaker tests with a live meter.
- **Per-person volume (0–200%)**, a separate volume for each person's screen-share audio, click-to-silence, "Normalize voices" auto-leveling, deafen, and output-device selection.

### Spaces, rooms & moderation

- **Spaces** group rooms and are shared by invite code. A new Space is hosted on the creator's PC, or on a Community server when their router won't open a port for it; a Space can also use your own signaling server with a join secret.
- **Moderation**: a transferable **Space Owner** (gold crown) can kick, ban and unban, lock rooms or the whole Space, and move everyone online to a new Space with a fresh invite code. An automatic **Room Moderator** (silver crown, the longest-present member) covers kicks, room locks and soundboard mutes while the owner is away. All authority is enforced server-side.
- **Room governance**: the owner manages every room and their order; each member can create and manage one room of their own. A room keeps its settings (user limit, and soundboard, chat and reaction switches) across sessions.
- **Space customization**: the owner sets the Space's name, banner image and UI accent color, pins a note above Space chat, and can turn Space chat or shared folders off Space-wide.
- **Backup signaling servers**: the owner keeps an ordered failover list that every member walks in the same order, and any member can host a signaling server from the app during an outage.

### Chat

- **Space chat and room chat** side by side. New joiners get a short catch-up of recent messages.
- **End-to-end encrypted**: chat and whispers are sealed with a key carried in the invite code, and every call and file transfer is set up through a handshake sealed with it, so the signaling server relays only ciphertext and can't step into a call.
- **Whispers**: private messages to one or a few people anywhere in the Space.
- **Edit and delete** your own messages for everyone, slash commands (`/me`, `/status`, `/away`, `/sb`, `/react` and more) and `/roll` dice that neither the roller nor the server can rig, sealed like chat.
- **Images** sent P2P (paste, drop or attach; only metadata goes through the server), **replies**, **@-mentions** with autocomplete and an OS notification, **Ctrl+F search**, linkified URLs, and history that survives room switches and restarts.
- **Text-to-speech read-aloud** with synced per-user voice preferences.
- **Reactions**: floating emoji sent from the control bar, drawn over the sender's tile.
- **Unread taskbar badges** while the window is in the background.

### Files & shared folder

- **P2P file transfer**: send files to any online Space member from the sidebar (hover button, right-click or drag-and-drop), up to 32 files per batch behind a single accept prompt. Transfers stream over a dedicated WebRTC DataChannel with flat memory for 2 GB+ files, live progress cards (rate, cancel, "Show in folder"), and a disk-space check before starting.
- **Who can send you files** (everyone, trusted senders or nobody), a trusted-sender list that saves straight to a folder you choose, and upload and download speed limits.
- **Shared folder**: share one local folder per Space with everyone or with trusted viewers; they browse it and download straight from your PC.

### Soundboard

- **Bundled presets plus up to 200 custom clips**, auto-synced to everyone in the room, with groups, banks, a trim editor and custom tile colors.
- **25 bindable trigger positions** (keys or MIDI), an escalating cooldown against spam, and per-person or room-wide soundboard mutes.

### Keybinds & MIDI

- **Global hotkeys** for push-to-talk, mute, deafen, camera, screen share, leave room, compact mode and Do Not Disturb, plus panel, soundboard stop and mute, and text-to-speech keys, with conflict warnings.
- **MIDI controllers** can learn any binding, so a foot pedal works as push-to-talk.

### Identity & shell

- **Avatars** (in-app crop tool, synced Space-wide), **accent colors**, Online / Away / Do Not Disturb with auto-away, and a **custom status** (emoji, text and an expiry).
- **Do Not Disturb** silences other people's sounds, notifications and read-aloud, while your own button cues stay audible.
- **The "Blaze" UI**: light and dark themes, a personal or Space-wide UI accent, UI scale and reduced motion.
- **Flexible layout**: a 64px mini sidebar, a compact sidebar-only dock, chat and soundboard panels that resize and dock left or right, custom SVG room icons, and the system tray.
- **Settings** persist locally, with search, export/import and reset.
- **Auto-update**, plus in-app Help and "What's new" under About, which also lists a downloaded update's changes.

## Quick start (development)

```bash
npm install     # installs all workspaces and enables the pre-commit hook
npm run dev     # signaling server (ws://localhost:8080) + desktop app together
```

`npm run dev` frees port 8080 first. Other scripts: `npm run dev:desktop`, `npm run dev:signaling`, `npm run build`, `npm run typecheck`, `npm test`, `npm run probe:webrtc`, `npm run bench:encoder`.

To run a second dev instance against the same server (for a two-person test on one PC), start it with `CHICKADEE_INSTANCE=1`, which gives it its own settings folder (`%TEMP%/chickadee-dev-1`).

> **npm 11 note:** dependency install scripts are allow-listed in `package.json` (`allowScripts`), so `npm install` runs only the install scripts you approve (Electron downloads its binary on first launch). If you add one, approve it with `npm install-scripts approve <pkg>`.

## Build for Windows

Produces an NSIS installer via [electron-builder](https://www.electron.build/):

```bash
npm run dist                    # from the repo root
# or, from apps/desktop:        npm run dist:win
```

Output:

- `apps/desktop/release/Chickadee-Chat-<version>-installer.exe`: a classic wizard where you pick the install directory and get Start Menu and Desktop shortcuts. It installs per-user by default (no admin/UAC prompt). Its uninstaller offers an opt-in "Also delete my personal data" page.

Notes:

- **`npm run dist` needs a `CHANGELOG.md` section for the current version**: its `predist` step extracts that section as the update's release notes and fails without it.
- **Windows only.** The app relies on Windows-specific pieces: per-process WASAPI audio loopback for window share (`packages/process-loopback`) and the global keyboard hook behind the hotkeys.
- The installer is **unsigned**, so on first launch Windows SmartScreen shows a warning. Click **More info → Run anyway**. (Code signing needs a certificate and is not set up.)
- The app icon is generated from `apps/desktop/src/renderer/src/assets/chickadee-logo.svg` into `apps/desktop/resources/icon.ico` (committed). To regenerate it after changing the logo: `npm run icons --workspace @chickadee/desktop`.

## Releasing & auto-update

The **installer build** auto-updates in place via [electron-updater](https://www.electron.build/auto-update), checking this repo's **GitHub Releases**, which are also where first-time downloads come from. To ship a release:

1. Draft the patch notes. `/patch-notes` in Claude Code condenses the commits since the last tag into a new `CHANGELOG.md` section. **Read and edit it**: it is what users see under **See changes** when the update is ready.
2. Bump `version` in `package.json`, `apps/desktop/package.json` and `package-lock.json`, commit as `chore(release): v<version>`, and merge to `main`. `npm test` fails until `CHANGELOG.md` has a dated section for that version, so a release can't ship without notes.
   - **Merging to `main` redeploys the signaling server on Northflank and Render.** Server changes must be live before you tag a client that depends on them. If no server code changed since the last deploy, put `[skip render]` in the release commit's body to skip a pointless restart (never `[skip ci]`).
3. Tag that commit `v<version>` (e.g. `v0.7.0`) and push the tag.
4. `.github/workflows/release.yml` stops if the tag isn't `v` plus the `apps/desktop/package.json` version, typechecks, runs the tests and builds the Windows installer. It then creates the GitHub Release as a draft with the installer, its `.blockmap` (which makes a delta update possible and must be in every release) and `latest.yml` (the file electron-updater reads to detect a newer version), and publishes it only once all three are attached, so clients never see `latest.yml` before the installer. It finally re-fetches the feed anonymously to prove installed clients can see the release.

`scripts/release-notes.mjs` (the root `predist` hook) extracts the version's CHANGELOG section into `apps/desktop/release-notes.md`. electron-builder's `releaseInfo.releaseNotesFile` turns that into `latest.yml`'s `releaseNotes`, so About → What's new can show what the downloaded version contains. The full history is bundled into the app under **About → What's new**.

Installed apps check for updates ~10 s after launch and every 4 hours. A newer version downloads in the background (never during a call), then shows an **"Update ready (v…)"** card with **See changes** and **Restart & Update**; otherwise it installs on the next quit. A manual **Check for Updates** button lives in About (click the title-bar logo).

The voice pack and the LAME source live in a prerelease tagged `assets` in the same repo (a prerelease, because the updater reads only the latest full release); publish them with `scripts/publish-voice-pack.mjs` and `scripts/publish-lame-source.mjs`, which need `gh` logged in with write access. Releases are built by CI only: `npm run dist` builds the installer locally and uploads nothing.

## Connecting to a signaling server

> **Just want to run your own server without a development setup?** Follow the
> [step-by-step self-hosting guide](docs/self-hosting-signaling-server.md). It is aimed at end users,
> with no coding or Git required.

The desktop app needs a signaling server to broker the WebRTC handshake (it never relays media):

- **The app ships no server of its own.** Each Space runs on its creator's PC (**This PC**), on a public server picked from the **Community** list, or on a server you enter (**Custom**). The list is `servers.json` in [ChickadeeChat/chickadee-community-servers](https://github.com/ChickadeeChat/chickadee-community-servers); open a pull request there to list a server you run. Its address lives in `apps/desktop/src/main/buildDefaults.ts`; a fork edits that file.
- **Dev** (`npm run dev`) also starts a local server at `ws://localhost:8080`: pick **Custom** with that address, or **This PC**.

A Space made with **Create Space** is hosted on its creator's PC when their router will open a port for it; when it won't (UPnP is off by default on many ISP routers), the dialog preselects **Community**. A Space's invite code carries its server and backups, so a friend who joins needs no list. When friends can't join a hosted Space, see [Hosting a Space on this PC](docs/hosting-on-this-pc.md); to keep a Space up from a PC with no window open, see [Hosting from an always-on PC](docs/hosting-on-this-pc.md#hosting-from-an-always-on-pc).

A system environment variable, or a `.env` file placed **next to the `.exe`** (only that folder is read; a real environment variable wins), can point the app at another community list or add TURN:

  ```env
  # optional: another community server list
  CHICKADEE_COMMUNITY_LIST_URL=https://example.com/servers.json
  # optional TURN for symmetric-NAT / internet play (see below)
  CHICKADEE_TURN_URL=turns:your-turn-host:5349
  CHICKADEE_TURN_USERNAME=user
  CHICKADEE_TURN_CREDENTIAL=pass
  ```

Inside the app:

- **A Space can point at its own server** (URL + join secret), set when creating or joining it, or later in Space Settings → Connection. A Space walks only its own server and backups, so a private Space never falls back to a public one.
- **The Space Owner can add backup servers** in Space Settings. Every member stores the list, so it still works when the main server is down.
- **Any member can host a signaling server on their own PC** (Space Settings → Connection → Where it lives → "This PC"). It asks your router to forward its port (UPnP, then NAT-PMP) and shows whether friends outside your network can reach it, and the Space's invite code carries the public and LAN addresses. It speaks TLS with a certificate the app makes for itself, and every address in the code names that certificate's fingerprint, so friends' apps trust it with no certificate authority. It runs without a join secret; if the router does not cooperate, forward the TCP port by hand.

To self-host, deploy from `apps/signaling/` (a `Dockerfile` is provided; build it from the repo root; it runs on Bun). [.env.example](.env.example) lists the common keys. The server's capacity limits (`CHICKADEE_MAX_*`) are documented in `apps/signaling/src/config.ts`.

### Security & access model

The signaling server only brokers the WebRTC handshake and presence; it never sees media. By design it is **open**: any client that knows a `spaceId` (generated locally and **not a secret**) can join that Space's rooms. For casual use among friends this is fine. For a private deployment, lock it down with these **server-side** env vars:

- `CHICKADEE_JOIN_SECRET`: require every client to present a matching shared secret when it joins (members enter it as the Space's join secret). Mismatches are rejected.
- `CHICKADEE_ALLOWED_ORIGINS`: a comma-separated `Origin` allowlist (the desktop client sends none, so an empty value allows all).
- `CHICKADEE_SOURCE_URL`: where the server's source is published, shown to its users in Settings → Connection (default: this repo; set it to your fork when you run a modified server for others, as AGPL-3.0 section 13 asks; empty sends none).
- `CHICKADEE_TRUST_PROXY`: read each client's address from the `X-Forwarded-For` header your reverse proxy adds (default on). Set it to `false` when clients connect to the server directly, or anyone can claim any address and get past the per-IP connection cap.
- `PORT`: the listen port (default 8080).

The server also caps inbound frame size, total connections, connections per IP and members per Space. It rate-limits each connection and validates and clamps every client-supplied field (names, avatars, room lists, file-offer metadata and so on). Moderation authority (kicks, bans, locks) is checked server-side too. These mitigations reduce abuse but are **not** authentication. Chat lines, reactions, whispers and each member's name, avatar, accent, voice, status and soundboard clips are end-to-end encrypted under the Space key in the invite code, so the server never reads them; so are the names and sizes in a file offer or a shared-folder download, and the Space's name, banner, accent and room names; everything else it relays (who is in which room, who talks, shares or sends files to whom, and roughly how long each message is) it can read, so treat a public signaling deployment accordingly.

### Play over the internet

Mesh P2P connects peers directly. Most home networks get through with STUN alone (three independent STUN servers are on by default; `CHICKADEE_STUN_URLS` replaces them). A pair where both sides sit behind **symmetric NAT**, though, needs a **TURN relay** to forward media. The app ships no TURN by default: the app is pure P2P, and free public relays only slowed every connection down. If you need relay coverage, run your own TURN (e.g. [coturn](https://github.com/coturn/coturn)) and set the `CHICKADEE_TURN_*` variables above.

A Space hosted on your own PC needs no TURN: the app asks your router to forward its port (UPnP, then NAT-PMP), and Settings → Connection shows whether friends outside your network can reach it. If your router does not cooperate, forward the TCP port by hand.

## Testing

- **Unit tests**: `npm test` runs the Vitest suites in every workspace. They cover the pure logic (WebRTC mesh and encoding decisions, signaling arbitration and moderation authority, sanitizers, settings defaults and backups, file-transfer flow control) plus guard tests that fail when bookkeeping is skipped: a CHANGELOG section for the version, every IPC channel declared once, every wire message round-tripping its parser, every setting findable in Settings search.
- **Pre-commit hook**: `npm install` enables `.githooks/pre-commit`, which runs `npm run typecheck` and `npm test` and refuses a commit while the tree has unstaged or untracked changes.
- **Signaling smoke test**: `node scripts/smoke-test.mjs` exercises the live protocol end-to-end against `ws://localhost:8080`. Start the server first, and use a **freshly started** one: the moderation, governance, identity and Space-name phases fail on state left over from an earlier run.
- **WebRTC probe**: `npm run probe:webrtc` measures what Chromium actually does with the encoding settings (~2.5 min; `-- --quick` for ~1 min).
- **Encoder bench**: `npm run bench:encoder` measures what sharing a window costs the sharer in CPU, GPU, memory and power (Windows, ~2.5 min; `-- --quick` for one round).
- **Manual media check**: WebRTC audio and video can't be verified headlessly. Run two app instances in the same room (see `CHICKADEE_INSTANCE` above), with headphones so speakers don't feed back into microphones.

## Licence

Copyright (c) 2026 The Chickadee Chat contributors. Chickadee Chat is free software under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`): you may use, change and share it, and a changed version that you distribute, or run as a server for others, must offer its source under the same licence. It comes with no warranty.

Bundled third-party software keeps its own licences: the app lists them under **About → Legal**, and the installer ships their full texts as `THIRD_PARTY_NOTICES.txt` (generated by `scripts/third-party-notices.mjs`).

Contributions come in under the same licence, with a sign-off on each commit: see [CONTRIBUTING.md](CONTRIBUTING.md).
