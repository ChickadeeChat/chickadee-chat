# Media: mesh, encoding & audio

The WebRTC media mesh, the stage, video encoding, screen capture, the audio engine, per-peer volume and the voice gate. The stage slot's server side is Pattern 2 in [protocol.md](protocol.md).

## The stage

- **At most ONE high-quality "stage" stream per room** (a spotlighted screen OR camera); every other webcam is a compressed thumbnail. This asymmetry, not a low headcount, is what keeps an 8-way video mesh safe.
- **Screen shares auto-claim the stage** (an App effect on `mesh.sharingScreen`); cameras spotlight via the `.tile__spotlight` button.
- **A screen share lives only while it holds the stage**, the one place a screen renders. One that is taken over is stopped and its sharer gets a toast naming who took it (a taken-over camera keeps running as a thumbnail); declining the take-over prompt stops the share it was raised for. Left running, it would keep sending to viewers with nothing on screen.
- **`useStageSpotlight` is the client side of the slot**: claim/release intent (`desiredStageKindRef`), screen-share auto-claim, the take-over prompt, being taken over, and re-claim after reconnect.
- **Layout follows the spotlight only**: `theater = spotlightHolderId != null`. The derivation (holder, subscription, stream kind) is the pure `selectStage` (`lib/stageSelection.ts`); App resolves its ids to live `Peer`/`MediaStream` objects. Theater renders `.presentation` (`ScreenView`, screen or camera by its `kind` prop, plus a `.filmstrip` of everyone); otherwise `.grid` serves both Voice Lounge (no video) and Gallery, with `ParticipantTile` choosing avatar or video per tile. Grid CSS handles up to 9 tiles.
- **Grid and filmstrip share one `tiles` fragment with stable `key={peer.id}`**, so React reconciles across the layout change. Each remote tile is a `PeerTile` that selects its own peer from presence, so a speaking edge re-renders that tile alone; App passes only what it owns (media, volume, the subscription, the role).
- **Viewing is opt-in, stage included** (`videoSubscriptions`, "Watch"): a non-subscriber sees a "Watch [name]" placeholder and never pulls the stream.

## Mesh

- **Full mesh**: every peer holds one `RTCPeerConnection` per other peer; the server only relays SDP/ICE.
- **`webrtc/peerLink.ts` is one link with perfect negotiation** (polite/impolite, glare-safe). Senders: audio at creation or `setLocalAudioTrack`, `setLocalVideoTrack`, `setLocalScreenStream` (add once, then `replaceTrack`).
- **Every mic attach goes through `setLocalAudioTrack`**, onto links that existed before the mic opened too. One built from a peer's offer already holds that offer's receive-only mic line, a sender with no track, which PeerLink's `addTrack` reuses (keeping the mic the first Opus m-line) and caps. A raw `pc.addTrack` or a `getSenders()` check misses both.
- **`hooks/usePeerMesh.ts` orchestrates**: it owns the local mic/camera/screen streams and a `peerLink` per peer, in refs (imperative WebRTC objects stay out of React state), and exposes the `remote` snapshot map plus `toggleMic`/`toggleCamera`/`startScreenShare`/`stopScreenShare`. Signature: `(signaling, PeerMeshOptions)`: it takes `subscribe`, `send` and `setMirror` off signaling, reads the status and the roster from the presence store, and its options are `{iceServers, media, userId, onHealthChange, onInputDeviceStale, onCameraDeviceStale}`. Pure helpers: `webrtc/mediaProfile.ts`, `webrtc/mediaConstraints.ts` (`createMicProcessingGraph`, `RESOLUTION_MAP`, the constraint builders), `webrtc/meshLogic.ts` (`deriveWants`, `classifyPeerStreams`).
- **Screen vs camera classification**: a sharer broadcasts its screen `MediaStream.id` in `screen-state` (and `welcome` carries it for mid-share joiners); the receiver matches incoming `ontrack` streams against it in `recomputeRemote`, robust to message/track ordering. The decision is the pure `classifyPeerStreams` (last non-screen id wins); `recomputeRemote` reuses the same `cameraStream` object, keeping its identity stable across camera on/off.
- **A new WebRTC consumer gets its own message types and its own link** (see file transfer); an inbound `offer` is always a mesh link.

## Media profile

- **The capture and encoding settings become ONE value, `deriveMediaProfile(MediaSettings)`** (mic constraints by device, camera and screen constraints, `MeshEncoding`), carried in `profileRef`. Capture callbacks read constraints through the ref, so a resolution change reaches the next camera or screen start.
- **The hook memoises on `mediaSettingsSignature`, not object identity**, so App can pass a fresh object literal every render without re-acquiring the mic.
- **The re-apply-to-senders effect keys on the narrower `encodingSignature`**: `setParameters` per link is not free, and keying on the whole profile would re-apply on every tick of the mic-volume slider.
- **The profile carries its `MediaSettings`**, so the imperative fast-path setters (`setNoiseSuppression`, `setInputDevice`) re-derive from it. Each runs as its key's setting effect, so the next render's derived profile lands on the same value.
- **The camera device is a capture setting like the mic's**: `cameraDeviceId` is part of `MediaSettings` (a reflective test forces it into `mediaSettingsSignature`) and absent from `encodingSignature`, so a camera pick pushes no `setParameters`. `cameraConstraintsFor(deviceId)` is parameterised like `micConstraintsFor` because the stale-device retry passes `''`, and `onCameraDeviceStale` clears the persisted key as `onInputDeviceStale` does.
- **A camera pick while the camera is live restarts it** (stop + start; no audio graph or must-not-drop sender to preserve), keyed on the id actually opened, so the fallback to `''` cannot trigger a second restart.
- **Settings → Video lists cameras from `useMediaDevices.videoInputs`** and offers an opt-in preview (`hooks/useCameraPreview.ts`) behind a button, so opening Settings never lights the webcam LED. It uses the mesh's constraint builder and yields to a live camera instead of opening a second handle.

## Link health

`webrtc/connectionHealthPolicy.ts` (pure) drives the one interval in `usePeerMesh` (`setInterval`, never rAF).

- **Inbound-audio packet advance is the ground truth**, sampled from `getStats()` every 2 s into `evaluateHealth`. `connectionState` can say `'connected'` over dead RTP, and a `'connecting'` label can lag flowing media. Opus DTX keeps even a MUTED peer sending ~2.5 comfort-noise packets/s, so zero delta means transport death, never silence. A link that has never received (a peer with no mic sender) is exempt via `hasReceived`.
- **Escalation**: packets frozen 6 s on a once-live link → `restartIce` → verified by stats → **scoped relink** (one pair torn down and rebuilt via `relink`, never the whole mesh) → after 3 failed relinks, `'failed'`. A link stuck in `new`/`connecting` for 10 s (an offer or answer lost in the fire-and-forget relay) relinks directly.
- **The health entry survives relinks** (so the attempt cap cannot reset) but its packet baseline resets to 0 with the fresh pc. The relink RECEIVER resets baseline and `createdAt` in its `case 'relink'` handler, since it never runs the reducer's relink transition.
- **`reconcileMesh` is the backstop** (10 s grace, because mesh listeners see messages before presence state updates): it closes links whose peer vanished and rebuilds peers left linkless.
- **`RemoteMedia.health`** (`'ok' | 'recovering' | 'failed'`, patched only on transitions) drives the tile's `.tile__conn` pill and outranks the raw `connectionState` label.

## Video encoding (`webrtc/encodingParams.ts`)

- **`VideoRole` is `'stage' | 'thumbnail'`.** A thumbnail is fixed at any tier: ~200 kbps, `scaleResolutionDownBy` 3, 15 fps.
- **The stage runs ONE composed pipeline, `computeStageEncoding`**: the tier ceiling, then `applyUploadBudget` (`min(tierCap, budget / viewers)`, so total stage upload stays ≈ budget however many watch), then `applyResolutionDerate`. Settings → Video quotes numbers from this same function, so the summary cannot drift from the wire. Extend caps here, not in `peerLink`.
- **The base bitrate table is per resolution at 30 fps; framerate is priced `sqrt(fps / 30)`** (60 fps ≈ 1.4x), since inter-frame prediction absorbs most extra frames. Priced at nothing, 60 fps halves the per-frame budget and `maintain-resolution` drops frames to compensate.
- **`applyResolutionDerate` keeps a higher resolution from costing quality.** Once `budget / viewers` cannot carry the pixels (4K to 4 watchers on the default budget is 0.012 bits/pixel/frame), `maintain-resolution` would spend the shortfall on framerate and turn a game into a slideshow. Under a per-kind bpp floor (screen 0.05, camera 0.04; screen content breaks up sooner) it sets `scaleResolutionDownBy = sqrt(floor / bpp)`, capped at `MAX_DERATE` 4 and skipped under a `MIN_DERATE` 1.15 deadband, so the defaults (0.048 bpp at 4 watchers) do not read as a permanent derate. `resolutionLabel` reports the result on both surfaces.
- **`applyVideoEncoding` assigns `scaleResolutionDownBy` unconditionally**: a stage encoding omits it unless derated, and a guarded assignment leaves a thumbnail → stage promotion stuck at 1/3 scale.
- **The budget is the user's Total upload limit** (`uploadBudgetMbps`; `0` = unlimited, tier cap only; default 20 Mbps, `STAGE_UPLOAD_BUDGET_BPS`). **It bounds the STAGE only**: thumbnails and all audio sit outside it, ~1.7 Mbps more in a full room.
- **`usePeerMesh` gets `myStageKind`/`selfWatcherCount`/`uploadBudgetBps` from App** and re-applies caps to every sender through `applyEncoding()`, without renegotiation.
- **No simulcast**: each sender has one role at a time, so `peerLink.applyVideoEncoding` sets a single `encodings[0]`.
- **Tier and budget are ONE control**, because `min()` collapses them (at 3 watchers `max` and `high` send identical bytes). `components/settings/qualityPresets.ts` holds the preset table and DERIVES the current preset from the two stored keys, with no third key; an off-table pair reads as Custom.
- **The pair is edited from two surfaces**, Settings → Video and the control-bar Video menu; both read `useSetting` directly. The menu labels each option with what will be sent at one watcher (`High (30 Mbps) — 1500p`, via `QualityPreset.short`), because `CustomSelect` shows the selected label on its trigger and the menu has no room for a warning line.
- **Settings → Video places each figure in the section whose controls produce it**: a `Sends` row per kind (1 watcher and full room on separate lines), plus one red line when resolution and quality disagree even at one watcher.

## Screen capture

- **Keep the custom in-app picker** (`ScreenSharePicker.tsx`: thumbnails, audio, resolution/fps) with `useSystemPicker: false`. main's `desktopCapturer` lists sources over IPC, and `getDisplayMedia()` is fulfilled by `setDisplayMediaRequestHandler` in main. Electron's native `useSystemPicker` is macOS-15+ only and experimental (electron/electron#45306), and Windows needs the loopback handler anyway.
- **A WINDOW share's audio comes from that window's own process tree** via `packages/process-loopback`, a first-party N-API module (Windows 10 2004+) over WASAPI process-loopback (`AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`, what OBS calls Application Audio Capture). Because it captures a different process, Chickadee's own peer-voice mix can never be in it, so nobody hears a talker twice.
- **Whole-system loopback cannot be filtered**: Electron's `audio: 'loopback'` captures everything on the default output, our voice mix included. `restrictOwnAudio` is specced (`w3c/mediacapture-screen-share#317`) to filter only Chromium's tab/window audio graph and does nothing on OS loopback (confirmed by test); Chromium also skips its audio processing for desktop-capture tracks. Routing peer voices away from `ctx.destination` cannot fix it either.
- **The path**: main's `chickadee:set-share-source` handler parses the hwnd from the source id `window:<hwnd>:<flag>` (the pure `screenShareLogic.parseHwndFromWindowSourceId`), resolves the PID (`resolvePidFromHwnd`), starts capture and pushes raw 16-bit stereo 48 kHz PCM over `chickadee:screen-audio-frame` (a preload `subscription()` channel). `startScreenShare` turns the frames into a `MediaStreamTrack` with `MediaStreamTrackGenerator`/`AudioData` (ambient-typed in `webCodecsInsertableStreams.d.ts`) and adds it to the outgoing stream; `getDisplayMedia()` is then requested video-only.
- **A full-display share has no owning process**, so it falls back to whole-system loopback, echo risk included; `ScreenSharePicker` warns inline. `setShareSource` resolves to `'process' | 'system' | 'none'` so the renderer builds the matching path.
- **The native module**: `binding.gyp` + N-API C++, prebuilt with `prebuildify --napi` (`npmRebuild: false`). The prebuilt `.node` and compiled `dist/` are committed (the `.gitignore` carve-out), since a first-party module has no registry download to fall back on. The activation completion handler must implement `IAgileObject`, or `ActivateAudioInterfaceAsync` fails synchronously with `E_ILLEGAL_METHOD_CALL`; generic WASAPI loopback samples omit it.

## Audio engine

- **One shared `AudioContext`** (`lib/audioContext.ts`), used by SFX and the mesh. `usePeerMesh` disconnects its nodes on teardown and leaves the context open, because SFX needs it across join/leave cycles.
- **Everything heard locally connects to `getMasterBus()`**, a single brick-wall limiter (`DynamicsCompressorNode`, −1 dBFS, ratio 20) wired once to `ctx.destination`, so stacked gains and several talkers cannot clip. The mic graph (→ `MediaStreamDestination`) and analyser taps bypass it.
- **The output device is a property of the one context**, set by `setOutputSink()` from one App effect on `outputDeviceId`, never per tile.
- **Per-peer playback sources from the STREAM with `createMediaStreamSource`**, then mutes the `<video>` (`usePeerAudioGraph`, over the stream-agnostic `hooks/useAudioGraph.ts`: source → optional normalize compressor → `GainNode` → master bus). `createMediaElementSource` binds the element permanently (StrictMode's remount throws "already connected") and yields silence for remote WebRTC streams in Chromium. The graph rebuilds on `[cameraStream, isSelf, normalize]`. Without an `AudioContext`, `audioRouted` stays false, the `<video>` stays unmuted and an effect applies `el.volume` (0-1), so volume and Deafen still work without boost.
- **`ScreenView` builds a graph only for a remote SCREEN's audio track**, and its `<video>` is muted for every remote kind: a spotlighted camera has no separate audio (their mic plays through their filmstrip tile), so an unmuted stage video would play the voice twice.
- **Opus is tuned PER M-LINE** (`tuneOpusSdp({mic, screenAudio})`, `webrtc/sdp.ts`): the mic is mono voice, screen audio is genuine 48 kHz stereo (`numberOfChannels: 2`). Lines are matched by **ordinal**: peerLink adds the mic sender first (at construction, or into an early offer's mic line) and screen audio only when a share starts, so the mic is always the first Opus m-line on both ends. A stream id cannot work, since when we ANSWER the screen-audio line is the peer's. Omitting `stereo`/`sprop-stereo` means mono (RFC 7587 defaults them to 0).
- **The audio bitrate needs BOTH the SDP and `setParameters`**: `maxaveragebitrate` binds the SENDER only when it is in the sender's REMOTE description, so the fmtp caps what peers send us and `peerLink.applyAudioEncoding` (`setParameters` on the mic and screen-audio senders) caps what we send, applying at once without renegotiation.
- **Every voice tier states an explicit bitrate**; a tier that falls through to the codec default gets 32 kbps mono. The mic is never captured in stereo. `audioQuality` is validated on read, so an unknown stored value falls back to the default.
- **Audio-decision loops run on `setInterval` (~20 ms), never `requestAnimationFrame`**: rAF stalls when the window is minimized, which would freeze the VAD. `backgroundThrottling: false` keeps timers at full rate minimized. `useVoiceActivation` reads an `AnalyserNode` RMS every `COMPUTE_INTERVAL_MS`, timestamped with `performance.now()`, so cadence affects responsiveness, not correctness.

## Per-peer volume

- **Per-peer volume is 0-200%**, live by `peer.id` and persisted by `userId` (`usePeerVolumes`, which also exposes `mutedUserIds` and the userId → session-id bridge for the sidebar). "Normalize voices" is a listener-side auto-level.
- **Silence IS volume 0**: there is no per-peer mute flag (`pvMuted` is `volume <= 0`). The tile's volume icon sets 0 and restores the previous level from a session `lastNonZeroVolumeRef`, through `handleVolumeChange`, so silence persists by `userId`.
- **Screen-share audio has its own per-peer volume** (`usePeerScreenVolumes`, persisted as `peerScreenVolumes`), on the same generic `usePeerVolumeControl`, so a peer's game audio can be muted or boosted without touching their mic.
- **Reset volume** (Settings → App, arm-then-confirm) clears both maps, live and persisted. It is one button, not a list, because `peerVolumes` stores no display names.

## Voice controls

- **Input modes**: Voice activation (VAD with a sensitivity threshold, shown as one unified sensitivity bar) and Push-to-Talk. Global PTT / mute / deafen hotkeys (hold or toggle) are captured system-wide ([bindings.md](bindings.md)).
- **Push-to-talk has its own release hangover `pttReleaseMs`**, the twin of `vadReleaseMs`: releasing on the last syllable would clip it, so the gate holds the mic open on a timer.
- **Start muted / Start deafened** (Settings → Voice & Audio → Default States) are PREFERENCES seeded once into the gate's `useState`, not a remembered live state: mute is edge-driven from four sources, hold-mode keys included, so persisting it would silently mute the next launch. A started-muted client still announces on join, because `mic-state` is a Local Peer mirror, which reaches every new socket.
- **Other voice settings**: Chromium noise suppression, mic volume + boost, a mic test on the input device row (loopback through the master bus plus a live level check, disconnecting on tab change or modal close), and a speaker test on the output row that uses `playSfx` at a fixed volume, so it works with every cue toggle off and the SFX volume at zero.

## Voice gate

- **One module owns whether the mic is open**: `hooks/useVoiceGate.ts` over the pure `lib/voiceGate.ts`. `micOpen({muted, pttHeld, hangover, vadOpen}, mode)` is the whole decision and `apply()` the only caller of `setMicEnabled`: an edge mutates the state and asks again. Three rules fall out of it: **mute is the master switch** (a PTT press while muted opens nothing and plays `ptt-blocked`; muting cuts transmission in the same tick), **a mode change re-derives**, and **a hangover that outlives its intent is harmless**.
- **Two rules are stated where they happen**: arming a release cancels the pending one (or the first release cuts the second one's tail), and **muting drops every standing request** (a latched key, its hangover and the VAD's last state), because the VAD stops while muted and unmuting would otherwise transmit a blip from a stale open gate.
- **The gate's state is a ref; `muted` and `deafened` are React state.** A gate edge already costs one render through `micEnabled`; deriving it through state would make two on a 50 Hz path.
- **The VAD is an INPUT, not a writer**: `useVoiceActivation` reports `onVoiceChange(open)` and touches no mic. It restarts CLOSED whenever it goes active, so switching back to voice or unmuting takes real speech to reopen.
- **It sets three mirrors on the Local Peer, one site each**: `mic-state` on the INTENT (never a gate edge, or remote mute icons flicker as you talk), `speaking-state` on the transmit gate, `deafen-state` on deafened. None is re-sent on a room change; a fresh socket gets all three from the Local Peer.

## Speaking indicator

- **`selfSpeaking = transmitting` AND a mic stream exists**: the gated mic IS the speaking signal in both modes, so there is no self analyser. The stream check matters because `micEnabled` is `true` before a stream exists and after teardown.
- **Remote speaking state arrives off the wire**; tiles run no analyser.
- **The broadcast is edge-triggered**: `speaking-state` is sent from an effect keyed on the boolean, over signaling.
- **The visual is one static, accent-colored cue**: `ParticipantTile` sets `--accent`/`--accent-glow`; `.tile__avatar::after` draws a ring and glow (camera off) and `.tile--speaking` a border and glow (camera on), toggled by `showSpeaking = speaking && windowVisible`. It is a static opacity toggle, never a continuous animation.
- **Game detection is gone** (the `tasklist` scanner and `game-state` mirror were removed for performance); nothing sends `game-state`.
