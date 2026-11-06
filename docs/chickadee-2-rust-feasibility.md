# Chickadee 2.0 in Rust: feasibility study

Read-only study of `dev` at `a7943d61` (v0.8.1), 2026-11-06. Every claim about the current app cites the file or topic doc it comes from. Numbers marked **measured** come from the repo's docs or from `du` on `apps/desktop/release/win-unpacked`; everything marked **estimate** is engineering judgement and has not been measured.

**Assumption:** 2.0 may be a clean break. The app stays in a small test group, so a 2.0 client need not talk to 0.8.x peers or servers; everyone upgrades together.

**Verdict up front:** do not build Chickadee 2.0 as a Rust rewrite. Keep Electron and Chromium's WebRTC media stack, keep the Bun signaling server, and use Rust only as small, targeted native pieces where it removes weight or unsafe C++ that you would have to touch anyway. Re-open the question only on one of the triggers in section 5.

---

## 1. Current architecture footprint and pain points

### What the app is, by weight

| Area | Where | Size (measured, `wc -l`) |
| --- | --- | --- |
| Renderer (React, hooks, WebRTC, Web Audio) | `apps/desktop/src/renderer/src` | ~42.6k lines TS/TSX, ~10.4k lines CSS, 383 non-test modules |
| Main process | `apps/desktop/src/main` | ~13.4k lines |
| Preload + IPC table | `src/preload`, `src/ipc/channels.ts` | ~360 + 331 lines |
| Shared protocol, wire tables, sanitizers | `packages/shared/src` | ~9.2k lines |
| Signaling server (Bun + ws) | `apps/signaling/src` | ~5.7k lines |
| Native C++ | `packages/process-loopback` (414-line WASAPI core), `packages/win-tts` (153 lines C++/WinRT) | ~720 lines incl. TS shims |
| Tests | 282 test files under `apps/desktop/src` alone | |

The hard, valuable code is not glue. It is the policy layer written against WebRTC and Web Audio semantics: perfect negotiation and scoped relink (`webrtc/peerLink.ts`, `webrtc/connectionHealthPolicy.ts`), the stage encoding pipeline (`webrtc/encodingParams.ts`: tier cap, upload budget split per watcher, bpp derate), per-m-line Opus tuning by ordinal (`webrtc/sdp.ts`), the hardware-H.264-or-VP8 verdict from `getStats().powerEfficientEncoder` (`hooks/usePeerMesh.ts`), the voice bus that keeps one stable mic track across device swaps (`lib/localCapture.ts`), and the E2EE seal/open layer (`lib/chatCrypto.ts`, `lib/spaceCipher.ts`). Any rewrite re-implements all of it; none of it disappears.

### Installed footprint (measured, `win-unpacked`)

- **477 MB unpacked**, of which the Electron executable is 250 MB and `resources.pak` 13 MB; the installer is ~130 MB (`docs/agents/electron-shell.md`, Releasing).
- `app.asar` 13 MB; `app.asar.unpacked` 108 MB, of which **`ffmpeg-static` is 80 MB**, `onnxruntime-node` 16 MB (already trimmed to win32/x64, no DirectML), the two first-party `.node` modules 12 MB with their package dirs (the binaries themselves are 0.77 MB and 0.98 MB); `win-keyhook` was not yet part of this measurement.

So beyond Chromium itself, **the single largest payload is ffmpeg**, used for one job: soundboard import (`main/soundboardTranscode.ts`: decode anything, `atrim`, `dynaudnorm`, 48 kHz, `libmp3lame`).

### Runtime footprint

**Measured 2026-11-06** (details below the list of processes). A call runs Electron's browser process (main + the embedded signaling server when hosting), the GPU process (hardware H.264 encode/decode), one renderer (React, WebRTC, the AudioContext, the RNNoise worklet), Chromium's network/audio utility processes, and on demand the speech `utilityProcess` (`main/speechHost.ts`, onnxruntime-node + Kitten).

Method: four instances of the built app (`electron-vite build` output, unpackaged, `CHICKADEE_INSTANCE` slots 10-13) on one machine, against a local server on :18080, driven through CDP DOM calls. Per-process CPU from `TotalProcessorTime` deltas over 30 s, as % of one core; memory as private bytes (working set double-counts shared pages). The share source was a 1920x1080 window of moving shapes; stats read from the live `RTCPeerConnection`s confirmed NVIDIA H.264 Encoder MFT at 1906x1072, 29 fps to all three viewers (~4.5 Mbps each), D3D11 hardware decode. Output volume was 0 (no feedback), mics open, no camera.

| Scenario (per instance) | CPU, % of one core | Private memory |
| --- | --- | --- |
| Lobby, settled (connected, not in a room) | 0.8-1.1% | ~240-265 MB at launch; ~400-430 MB after a call |
| 4-person voice call | ~9% (renderer 7%, audio service 1.5%) | ~360-375 MB |
| Viewer of a 1080p30 stage | ~24% (renderer 13%, GPU 5.5%, audio 3%, network 2%) | ~405-415 MB |
| Sharer, 3 viewers, window audio on | ~92% (renderer 36%, GPU 35%, main 12%, network 6%, audio 3%) | ~685 MB (GPU process 283 MB) |
| Sharer, window audio off | ~82% (renderer 29%, GPU 33%, main 10.5%) | ~678 MB |

What the numbers say:

- **Electron's own process is small.** The browser process (main) holds 74-78 MB private and ~0% CPU outside a share, plus 10 MB for crashpad. Everything else is Chromium's media machinery (renderer, GPU, audio, network, video capture services), which a WebView2 shell keeps and a Rust media stack must replace. The ceiling on what Option B can save is therefore roughly main's ~75 MB, not hundreds of MB.
- **Window capture runs in main**: ~10% of a core on the sharer with audio off. The process-loopback PCM over IPC (pain point 4) costs only ~2% of a core in main plus ~6% in the renderer, so it is not worth a redesign on its own.
- **A `video_capture` utility process (~64 MB) starts in every voice call with no camera on and stays after leaving the room.** Cause, measured in a hidden Electron 45 harness: any `devicechange` listener or `enumerateDevices()` starts Chromium's `VideoCaptureService` (65 MB, mostly NVIDIA D3D driver DLLs), and it never exits; opening the mic does not. `lib/localCapture.ts` subscribed to the shared device scan for the whole call to retry a missing mic. **Fixed** by listening for `devicechange` only while the mic is missing: the same 4-person voice call now runs no `video_capture` process, ~300 MB private per instance instead of ~365 MB. Nothing to do with Rust.
- **Memory after a call is a one-time warm-up, not a leak** (10-cycle soak: join, 1080p stage share watched by three, leave; GC forced through CDP before each sample). The first call adds ~60-70 MB per instance (renderer ~+38, GPU ~+28) that stays; cycles 2-10 add ~1 MB each in total, the JS heap grows 6.7 -> 7.6 MB over all ten, and DOM node and listener counts stay flat. So what is retained is native (decoder pools, GPU buffers), not JS objects. One small trend: the sharer's main process grows ~1 MB per share (90 -> 99 MB), worth a look only if shares get much more frequent.
- **Frame rate is content-sensitive**: a first source that painted fresh random noise every frame dropped viewers to 7-18 fps at 2.5-4.3 Mbps with `qualityLimitationReason` still `none`. Incompressible content, not an app defect, but it shows the derate floor does not catch every case.
- Caveat: four instances shared one CPU and GPU, so per-instance figures include contention; a real call has one instance per machine.

Measured CPU facts already on record:

- Stage encoding: hardware H.264 ~17% of a core for one viewer, ~58% at four; VP8 ~78% for one and collapses at four (`docs/agents/media.md`, Video encoding). This cost lives in Chromium's encoder and the mesh topology (one encoder per viewer), not in Electron.
- RNNoise (Strong suppression): +1.65% of one core, 20.6 ms latency (`media.md`, Voice controls).
- A continuous CSS animation costs 13-19% of a core at 144 Hz, which is why nothing animates continuously (`ui.md`).

### Where the current stack actually hurts

1. **Installer and disk size.** 130 MB installer, 477 MB on disk. Chromium is the floor of that; ffmpeg is the largest removable item.
2. **Native build fragility.** Three first-party N-API modules with committed prebuilds (`media.md`, The native modules), `binding.gyp` + MSVC, the `.npmrc` `enable_thin_lto=false` workaround for `LNK1117`, and npm 11 `allowScripts` gating for `ffmpeg-static` (`electron-shell.md`, Install). Each Electron major is an ABI check.
3. **Hand-written COM in C++.** `process-loopback` needs `IAgileObject` on its activation handler or activation fails; `win-tts` must run on an MTA pool thread because `.get()` on an STA is illegal (`media.md`). These are exactly the bugs a memory-safe, typed binding would catch earlier, though both are already solved.
4. **Window-share audio crosses IPC as raw PCM.** `main/screenShare.ts:89` pushes 48 kHz stereo 16-bit chunks over the `chickadee:screen-audio-frame` event channel, and the renderer rebuilds a track with `MediaStreamTrackGenerator` (`lib/localCapture.ts`). ~192 KB/s of structured-clone traffic through main's event loop while sharing a window. Small, but it is the one hot path that crosses the process seam.
5. **Main-thread disk work.** `settings.json` (with banner data URLs) is re-serialized and fsynced on main at most once a second (`electron-shell.md`, Persistence). Fine today; a cost that scales with Space count.
6. **Platform-shaped workarounds that are Electron/Chromium-specific:** the drag-region ordering trap under scrims, `disable-lcd-text` for text weight shifts, `setResizable` resetting min/max on Windows, synchronous `resize` during `setBounds` (`electron-shell.md`, Window). These are real maintenance cost, but most are Windows + Chromium compositor facts that a WebView2 shell inherits and a native GUI replaces with its own set.

What does **not** hurt, and should not drive the decision: the signaling server (one Bun process, bounded maps, free tier, `deployment.md`), the IPC table (typed, tested by `ipc/channels.test.ts`), and the media mesh's CPU (owned by Chromium's encoders, already tuned).

---

## 2. Subsystem feasibility matrix

### 2.1 Media and real-time pipeline

**Today:** Chromium WebRTC via the renderer. Full mesh with perfect negotiation (`peerLink.ts`), one stage stream plus fixed 200 kbps thumbnails (`encodingParams.ts`), `encodings[0].codec` switching H.264/VP8 per role without renegotiation, H.264 profile picking (High > Main > Baseline, never `42e0`), `powerEfficientEncoder` as the hardware verdict, Opus DTX as the health ground truth, `restartIce` then scoped relink (`connectionHealthPolicy.ts`). Capture via `desktopCapturer` + `setDisplayMediaRequestHandler` with a custom picker (`ScreenSharePicker.tsx`). Audio graph: one shared 48 kHz `AudioContext`, master bus + limiter, per-peer `createMediaStreamSource` graphs, the voice bus. Chromium also supplies AEC3, AGC, its own noise suppressor, NetEQ jitter buffering, Windows Graphics Capture and Media Foundation hardware codecs.

**Rust equivalents (state as of mid-2026):**

- **webrtc-rs** (pure Rust, Pion port) and **str0m** (sans-IO): transport only. ICE/DTLS/SRTP/SCTP are there; there is no media engine: no AEC, AGC, NetEQ-class jitter buffer, congestion-driven encoder control, capture, or codecs. You bring all of that.
- **LiveKit's `libwebrtc` / `webrtc-sys` crates**: Rust bindings over Google's libwebrtc, so AEC3, NetEQ, Opus, VP8/H.264 and GCC come along. You inherit a large C++ build (prebuilt binaries per target) and you still write the Windows hardware encoder/decoder factory (Media Foundation or NVENC/AMF/QSV) yourself: Chromium's `powerEfficientEncoder` path is Chromium, not libwebrtc.
- Capture: `windows-capture` (WGC), `scap`, `xcap`. Audio IO: `cpal`, `wasapi`. Echo cancellation outside libwebrtc: `webrtc-audio-processing` (a wrapper over the same APM). Video rendering: `wgpu` textures.

**Migration risk: Blocker for Option C, Medium-High for Option B, none for Option A.**

Hidden traps found in this codebase:

- **Hardware H.264 is the reason the 8-way mesh holds 30 fps** (17% vs 78% of a core, measured). Without a Rust hardware encoder of equal quality, a Rust client regresses the core use case (sharing a game). Software H.264 was measured *worse* than VP8 (OpenH264 5 fps).
- **Wire interop with 0.8.x peers is not required** (clean break). A Rust client only has to agree with other Rust clients, so the Chromium-specific SDP workarounds (Opus lines matched by ordinal in `sdp.ts`, msid stability for `classifyPeerStreams`, one stream id for mic and camera) can be redesigned rather than reproduced. That removes a trap; it does not remove the engine work below.
- **Dropping WebRTC for raw QUIC (`quinn`, iroh) is more work, not less**: you would own congestion control, the jitter buffer, loss recovery (FEC/NACK) and A/V sync, all of which libwebrtc supplies.
- **Echo cancellation and DTX.** The health policy assumes Opus DTX keeps ~2.5 packets/s from a muted peer (`connectionHealthPolicy.ts`); webrtc-rs leaves DTX and AEC to you.
- **Screen-share picker.** WebView2 has no equivalent of `setDisplayMediaRequestHandler` that lets the host pick the source, so the custom picker (and its pairing with process loopback) needs a native capture path in both B and C.
- **Unpinned browser engine in B.** WebView2's evergreen runtime follows the user's Edge version; every measured media fact here (`H.264 High only with a hardware encoder`, `powerEfficientEncoder` from the first sample, the m-line order probe) was measured against a pinned Electron 45. A fixed-version WebView2 runtime fixes that but gives back most of the size win.

**Expected payoff:** essentially none for CPU (the encoders are already hardware and the cost is the mesh topology). RAM: a native media stack drops Chromium's renderer and GPU processes (estimate: low hundreds of MB in a call), but only in Option C, and only if it reaches parity.

### 2.2 OS-native and hardware integrations

**Today:** `packages/process-loopback` (WASAPI `AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`, PID from hwnd), `packages/win-tts` (OneCore `SpeechSynthesizer` over C++/WinRT on an MTA thread), `packages/win-keyhook` (a ~90-line first-party C++ `WH_KEYBOARD_LL` module) for global hotkeys in `main/hotkeys.ts` with pure matching in `main/hotkeyLogic.ts`, Web MIDI in the renderer, tray and frameless window in `main/tray.ts`, `main/windowManager.ts`, `main/windowSize.ts`, auto-update via `electron-updater` against R2.

**Rust equivalents:** `windows` crate (official, covers WASAPI activation and WinRT `Windows.Media.SpeechSynthesis`), `wasapi` crate, `napi-rs` for Node modules, low-level keyboard hooks via `windows` (`WH_KEYBOARD_LL`), `midir`, `tray-icon`, `tao`/`winit`, Tauri updater or Velopack.

**Migration risk: Low** for porting the two first-party modules behind their existing TS shims (`packages/*/src/index.ts`). Traps:

- **Hotkeys must listen, never consume.** `bindings.md` relies on the keyboard hook only observing (bare-key PTT while gaming, Shift not breaking PTT). Tauri's `global-hotkey` uses `RegisterHotKey`, which *consumes* the key; the replacement must be a low-level hook, and it must keep `isHeld` and modifier-blind key-up semantics (`win-keyhook` already listens without consuming).
- **The `IAgileObject` and MTA rules** carry over to Rust unchanged; the `windows` crate makes them expressible (`#[implement(..., IAgileObject)]`, explicit apartment init) but not automatic.

**Expected payoff:** modest. Memory safety in ~570 lines of COM code that already works, a simpler build (`cargo` + `napi-rs` instead of `node-gyp` + MSVC quirks). No measurable runtime change.

### 2.3 Local ML and audio processing

**Today:** RNNoise as an `AudioWorkletNode` (`lib/rnnoise.ts`, `@sapphi-red/web-noise-suppressor`, needs `wasm-unsafe-eval`), Chromium's own suppressor as Standard, VAD as an RMS threshold on an `AnalyserNode` polled every 20 ms (`lib/micLevel.ts`), Kitten TTS on `onnxruntime-node` in a `utilityProcess` (`main/speechHost.ts`), soundboard transcode via `ffmpeg-static`.

**Rust equivalents:** `nnnoiseless` (pure Rust RNNoise), `ort` (Rust bindings over the same onnxruntime), `symphonia` (pure Rust decoding of MP3, AAC, FLAC, Vorbis, WAV, ALAC), LAME through `mp3lame-encoder`.

**Migration risk:** Low for TTS and the transcoder as sidecars; **High for moving noise suppression out of the renderer**, because the audio must then leave Chromium's graph and come back (latency, and the voice bus's single stable track is the invariant the whole mesh leans on, `media.md` Local capture). The worklet is already +1.65% of a core; there is nothing to win there.

Traps: `ort` wraps the same native onnxruntime DLL, so the 16 MB stays. Replacing ffmpeg narrows accepted input formats (no video containers, no Opus-in-WebM unless added) and changes output bytes for new clips (old clips keep their hashes, so the content-hash dedup in `soundboardHash.ts` is unaffected for existing libraries).

**Expected payoff:** the **ffmpeg replacement is the best size-per-effort item in this whole study**: 80 MB of the 108 MB unpacked payload, for one transcode function. Moving TTS from Node to Rust inside Electron gains nothing.

**Outcome (done, `05c2af28`, without Rust):** ffmpeg was replaced by Chromium's own decoder (`decodeAudioData`, which covers all eight accepted formats; symphonia has no Opus), a TypeScript port of the trim, fades and `dynaudnorm` (`lib/clipProcess.ts`), and the pinned `wasm-media-encoders` LAME build (a 133 KB wasm asset). A Rust sidecar lost because it needed a new toolchain, a committed binary and libopus for the same result. One trap was found and fixed: raw LAME output decodes 23 ms late in Chromium, so a LAME Info frame with the encoder delay and padding is prepended, and clips decode sample-exact. Measured on the same machine and toolchain: installer 153,776,202 -> 131,343,446 bytes (-21.4 MiB, -14.6%), installed app 499.5 -> 416.4 MB (-83.1 MB).

### 2.4 Networking, signaling and security

**Today:** Bun + ws, in-memory, single process (`apps/signaling/src`), embeddable inside Electron main for host mode (`src/embed.ts`, `main/localSignaling.ts`). Validation is one source of truth in TS: `CLIENT_WIRE`/`SERVER_WIRE` row tables (`packages/shared/src/wire.ts`) used by both client parse and server parse, `PEER_MIRRORS` driving both the server's `applyPeerMirror` and the client's `applyPresenceUpdate`. Server authority: stage slot (`evaluateSpotlightClaim`), moderation keyed on sealed `userId`, sticky Space state with LRU caps, chat catch-up buffer, roll nonces, rate limits. E2EE: Space key in the invite code, HKDF-SHA-256 to AES-GCM with AAD binding Space/channel/mid/sender, X25519 per-session whisper keys, all on WebCrypto (`lib/chatCrypto.ts`). 100 members per Space (`MAX_SPACE_MEMBERS`), 8 per room.

**Rust equivalents:** `tokio` + `axum`/`tokio-tungstenite`, RustCrypto (`aes-gcm`, `hkdf`, `x25519-dalek`).

**Migration risk: Medium with a TypeScript client, Low with a Rust client.** The risk is architectural, not technical:

- **The shared wire tables are the security boundary** ("anything from the wire is validated once, at parse", AGENTS.md). A Rust server beside a TS client means two implementations of every sanitizer and row, kept in lockstep, and `wire.test.ts`'s "every type has a row and a sample" guarantee no longer spans both sides. That is a regression in exactly the area that protects against a hostile server or client. **The objection vanishes if the client's protocol, sanitizers and crypto also move to one Rust crate** that both sides link: then a Rust server is the natural choice, not a risk.
- **Host mode embeds the server in Electron main.** A Rust server would ship as a sidecar binary for host mode, or host mode would have to keep the TS server anyway.
- **Byte-exact crypto interop** with WebCrypto matters only while a TS client remains; in a clean-break all-Rust design, RustCrypto on both ends needs no cross-implementation vectors.

**Expected payoff:** near zero. The server is bounded and idle-cheap; Bun is not the bottleneck at 2000 connections. Rust would matter only if the server became multi-tenant at scale, which is out of scope (`AGENTS.md`, Constraints).

### 2.5 UI and state management

**Today:** React 19, ~42.6k lines of renderer code and ~10.4k lines of CSS in the Blaze design: bento panel layout with drag/drop zones, tab groups and splits (`lib/panelLayout.ts`, `lib/bentoLayout.ts`), slice-selected module stores to keep VAD edges from re-rendering App (`usePresence(select)`, `useTransmitting()`), `.scroll-host` scrollers without scrollbars, selectable chat text, emoji, linkification, image lightbox, MIDI learn, settings modals. IPC is a typed table of ~116 entries (`ipc/channels.ts`) with a test that loads the real preload.

**Rust equivalents:** Tauri 2 (keeps this UI on WebView2), or a native GUI: `egui`, `iced`, `Slint`, `gpui`, `Dioxus` (native renderer still maturing), `Freya`, `Makepad`. AccessKit for accessibility.

**Migration risk:** Low with Tauri (the renderer is reused almost whole, the IPC table maps to Tauri commands). **High with a native GUI**: rich text selection, IME, emoji fallback, drag-and-drop bento zones, CSS-level design tokens and theme switching, and video tiles as GPU textures all have to be rebuilt in a framework where each is younger than its CSS/DOM counterpart. The performance discipline already in place (no continuous animation, transform/opacity only, no `backdrop-filter`, slice reads) means the DOM is not the cost center today.

**Expected payoff:** a native GUI saves the renderer's memory only if media also leaves Chromium (Option C), since WebRTC needs that renderer anyway. On its own, a native UI over Chromium media is the worst of both.

---

## 3. Architectural paths compared

Effort is for one developer with agentic coding, to parity with v0.8.1 (**estimates**). Footprint deltas are directional estimates; none were measured.

| | A: Targeted Rust modules / sidecars | B: Tauri 2 shell, WebView2 UI + media | C: Full native Rust (GUI + media) | D: A, narrowed (recommended) |
| --- | --- | --- | --- | --- |
| What moves | native modules, hotkeys, transcode, optionally server | main process (13.4k lines) + all native work to Rust; renderer kept | everything | natives only when next touched (the transcoder went to Chromium + wasm instead, section 2.3) |
| Effort | 2-6 weeks per piece | 3-5 months | 12-24 months, parity uncertain | 1-3 weeks |
| Installer size | -15 to -25 MB (ffmpeg) | large drop (no bundled Chromium) if WebView2 evergreen; little if fixed-version runtime | small (libwebrtc + GUI) | -21.4 MiB, measured (ffmpeg removed) |
| Idle/call RAM | unchanged | somewhat lower (drops Electron's Node main; WebView2 is still multi-process Chromium) | lowest, if parity is reached | unchanged |
| Call CPU | unchanged | unchanged or worse (lose pinned engine) | worse until a hardware encoder factory exists | unchanged |
| Media quality risk | none | medium-high: unpinned engine, screen picker + process-loopback path redesign, background throttling of the 20 ms VAD loop to re-verify | high: you own the Windows hardware H.264 path, AEC and jitter handling (no 0.8 interop needed) | none |
| Host mode (embedded server) | unchanged | must port server to Rust or ship a JS runtime sidecar | must port | unchanged |
| Maintainability | slightly better (one native toolchain) | two runtimes to reason about (Rust + Edge's Chromium you do not control) | one language, but you own a media engine | slightly better |

Option B deserves a fair note: it is the only path where a big size and some RAM win is real while the media stack stays Chromium. Its cost is concentrated where the app is most delicate: screen capture source selection, window-share audio injection, the background timer guarantee (`backgroundThrottling: false` has no exact WebView2 equivalent; a minimized/hidden WebView2 throttles), pinned-engine assumptions behind the encoding policy, and porting host mode. For a Windows-only app whose users already have it installed, that buys a smaller download at the price of re-proving the media path.

---

## 4. Keep a signaling server, or go fully P2P?

**Keep the server. Do not rewrite it in Rust.**

What the server does that a gossip network would have to replace, all present in `apps/signaling/src`:

- **Arbitration**: the stage slot (`handlers/spotlight.ts`, `evaluateSpotlightClaim`), sealed roll nonces (the roller cannot choose the dice), moderator succession (longest-present), room locks. Without a referee these become consensus problems between up to 8 (room) or 100 (Space) peers.
- **Authority and sticky state**: owner, bans keyed on sealed `userId`, identity tokens, fallbacks list, banners; they outlive every connection (`moderation.md`). P2P needs signed operation logs (owner-signed CRDTs) and someone online to serve them to a joiner.
- **Discovery and rendezvous**: an invite code is a Space id plus key; finding peers behind NAT still needs a rendezvous. libp2p/iroh-style networks need bootstrap nodes and relay servers, i.e. servers by another name, and relays are TURN in practice, which this project has vetoed.
- **Catch-up and fan-out**: chat replay buffers and 100-member presence fan-out with serialized-once broadcasts (`deployment.md`, Hardening).

The usual argument for P2P is trust, and it is already answered: the server is treated as hostile (names, avatars, status, chat, offers are sealed under the Space key; AAD binds every box to its context). What remains on the server is metadata and arbitration, which is the right split. Resilience is answered too: two providers plus an owner-managed backup list plus host mode (`deployment.md`, Failover). A Rust rewrite of the server alone would trade the one-source wire tables for a two-language boundary with no runtime gain. If the client ever goes Rust, rewrite the server with it on the same shared crate; never one without the other.

---

## 5. Recommendation and roadmap

### Recommendation

**Chickadee 2.0 should be Option D: Electron and Chromium media stay; Rust enters only as small native pieces with a measurable payoff.** Reasons, in order:

1. **The expensive things are owned by Chromium and already tuned.** Hardware H.264 via Media Foundation, AEC3, NetEQ, WGC capture and the measured encoding policy are what make an 8-way mesh with a game-quality stage work. No Rust path gets those cheaper; the one that keeps them (libwebrtc bindings) still lacks the Windows hardware encoder path Chromium provides.
2. **The code you would rewrite is policy, not plumbing.** ~60k lines of tested decisions written against WebRTC/Web Audio semantics move to new semantics. A clean break frees them from 0.8.x wire compatibility, but that was never most of the cost: the UI rebuild (C) or the re-proven capture path (B) is.
3. **The real, measured pain points are narrow**: installer size (ffmpeg is the largest removable piece), native build fragility, and a little hand-written COM. Each has a targeted fix.
4. **For a solo developer the opportunity cost dominates.** C is a year or more without user-visible gain; B is a quarter spent re-proving media that works today.

### What to do, in order

1. **Measure first.** Done for runtime (section 1): Electron's own process is ~75 MB and idle, and the call costs are Chromium media's, which confirms the recommendation. The `video_capture` process a voice-only call started is fixed, and a 10-cycle soak showed no leak.
2. **Remove ffmpeg.** Done (`05c2af28`) with Chromium decode + wasm LAME rather than a Rust sidecar: -21.4 MiB installer, -83.1 MB installed (section 2.3). The lesson for later Rust candidates: check first whether Chromium already ships the capability.
3. **Port only when touched**: `process-loopback` and `win-tts` to `napi-rs` + `windows` crate when either needs real new work; `win-keyhook` to a Rust low-level hook if its build issues bite, preserving listen-only, `isHeld` and modifier-blind key-up.
4. **Non-Rust fixes with similar payoff**: keep banner data out of the whole-file `settings.json` rewrite if Space counts grow. (Moving window-share PCM off IPC was measured at ~2% of a core and dropped; the sharer's larger cost, window capture in main at ~10%, is Chromium's Windows Graphics Capture readback and was closed after measurement: moving the downscale to the encoder left the sharer's total unchanged, see `docs/agents/media.md`, Screen capture.)

### Keep as-is

The renderer and its React state model, the whole WebRTC/Web Audio pipeline, `@chickadee/shared`'s wire tables as the single validation source, the Bun signaling server and host mode, WebCrypto E2EE, `onnxruntime-node` in the utility process.

### Traps to avoid

- A Rust GUI over Chromium media (pays both costs).
- `RegisterHotKey`-based hotkey crates (they consume keys and break bare-key PTT in games).
- Reimplementing the wire sanitizers in a second language.
- Trusting WebView2's evergreen engine for media behavior measured on a pinned Electron.
- webrtc-rs/str0m as a "drop-in" for Chromium WebRTC: they are transports without a media engine.

### Trigger to start a real Chickadee 2.0 (B or C) instead of polishing 0.8.1 toward 1.0

Start only if at least one holds, each checked against measurements, not impressions:

1. **A new platform becomes a goal** (macOS, Linux or mobile). Then a shared Rust core (protocol, crypto, policies) across clients starts paying, and B is the first step, still with libwebrtc-class media.
2. **Measured footprint is the top complaint and the shell, not media, is the cost**: step 1's numbers show Electron's non-media processes as a large share of in-call RSS, and testers name it.
3. **Chromium regresses a capability the app needs** (hardware H.264 via `encodings[0].codec`, `powerEfficientEncoder`, process-loopback injection via `MediaStreamTrackGenerator`) with no workaround across two Electron majors.
4. **A Rust media stack proves parity in a probe**: Windows hardware H.264 at 30 fps to 4 viewers with AEC on, between two Rust clients, under the same checks `npm run probe:webrtc` runs today. This is the decisive one; 1-3 only make it worth running.

If a trigger fires, build 2.0 as a **clean-break, all-Rust design**: one shared Rust core crate (protocol, wire validation, crypto, pure policies) linked by both the client and a Rust signaling server, libwebrtc-class media with your own Windows hardware encoder factory, and a fresh protocol with no 0.8 shims. Prototype the media probe first, before any UI work, since it is the part that can fail.

Until then, ship 1.0 on the current stack: the first outside invite, the pending hand-offs, and the measured footprint work above.
