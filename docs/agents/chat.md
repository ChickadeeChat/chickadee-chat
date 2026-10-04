# Chat

Space and room chat, the catch-up replay, reactions, embedded images, history and text-to-speech. Chat and reactions ride the signaling relay as one `chat` wire message; a room can switch either off (Room features, [moderation.md](moderation.md)), and the Space Owner can switch Space chat off.

## Messages and rendering

- **Messages group by sender**: one avatar + name + authority crown + time header per run, broken by a 5-minute gap, a day boundary or a reply. Deliberately tighter than Discord, which repeats the header per message. Day separators; full timestamp on hover.
- **Message text is selectable and copyable**, the one override of the app-wide `user-select: none`. URLs are linkified into `http`/`https`-only anchors. Only `` `code` `` spans and emoji-only jumbo messages render specially: no bold, italic or markdown, by design.
- **Per-message hover toolbar and right-click menu**: copy text, copy link, reply, and "Delete for me", which is local-only; the protocol has no delete-for-everyone.
- **A reply chip is resolved from the LOCAL copy of its target**, so a quote cannot be forged.
- **@-mentions** autocomplete over the channel's members (the room's, or everyone online in the Space), highlight the message, play the `chat-mention` cue (mapped into the `chat` custom-SFX slot), count on the title-bar badge even with the panel open, and raise an OS notification while unfocused (`notifyMentions`, via `notify('mention', …)`; see [ui.md](ui.md)). Other arrivals count only while the panel is closed. **Any opening of the panel clears the shown channel's count**, because the clear is a `chatVisible` setting effect in `useChat`: the button, the keybind and `/` all open it through that one write. The title-bar badge is the sum of both channels.
- **Ctrl+F** searches the room's buffer (text + sender name) with highlighting.
- **Scroll sticks to the bottom only when already there**, never mid-selection; otherwise arrivals are counted behind a "jump to latest" pill.
- **An arrival renders one row**: `ChatMessageRow` is `memo`'d and takes the message object itself (appended once, never mutated), its reply target's local copy, its image state as a string, and one actions object the panel builds once, whose handlers take the message. A handler that looked its message up by id would depend on the whole buffer, so every arrival would re-render every row.

## Space chat and the catch-up replay

- **Two channels, one wire message**: `chat` with `scope: 'space'` reaches every member of the Space through `broadcastSpace` (every room and the lobby); without it, the room. A reaction is always room-scoped (the parse strips its scope), so Space chat never spawns a particle. The panel opens wherever a Space is active: in the lounge it shows Space chat alone, in a room `<Space name>` / `<room icon> <room>` tabs with a dot on the one with unread. Entering a room selects its tab.
- **`useChat` owns one inbound handler and two `useChatLog`s.** Each log holds its own buffer, unread count and persistence; the Space log is stored under `SPACE_CHAT_KEY` (`__space__`, which no room slug can be) and survives room switches. One `useChatImages` serves both, keyed on the Space, since a room switch no longer empties every log; its fetch finds posters in Space presence, so an image is pullable from anyone online in the Space.
- **Identities and mention names come from Space presence** (`useSpacePresence`'s users), which also covers room members, keyed on a signature of what rows show, so a status flip or a speaking edge leaves the rows alone.
- **In a call, a Space message makes no sound unless it mentions you**, and is never read aloud; its badge and tab dot still count.
- **The server keeps a catch-up buffer per channel** (`CHAT_REPLAY_MAX` lines, never reactions, in `handleChat`) and replays it in `welcome`: `recentSpaceChat` on a fresh join, `recentRoomChat` on every room entry. The room buffer ends with the room session (`endRoomSession`). The Space buffer is sticky, so a line posted to an empty Space reaches whoever arrives next, and so carries its own LRU cap (`MAX_STICKY_SPACE_CHATS`), like banners; the owner switching Space chat off drops it.
- **A replayed line carries the sender's `name` and its `ago`, never a timestamp.** The replay lands before the joiner's presence does, so a presence lookup would name every sender "Someone"; and `at` stays on the receiver's clock, as for a live arrival (`at = now - ago`).
- **Replay merges silently**: no cue, read-aloud, notification or unread, and no entrance animation (its `at` predates the panel). Its images are queued like live arrivals. Every merge (disk restore and replay alike) goes through `mergeChatMessages`, which dedupes by id (the live copy wins, keeping its arrival time and the object a memoized row holds) and sorts by `at`, because the two overlap and either can land first.

## The chat switch

- **`chatEnabled` (default on, Settings → Chat) excludes this client from text chat**, mirroring `soundboardEnabled`: it hides the title-bar toggle, unregisters the panel keybind, closes an open panel (closes it, not just its button) and stops persistence.
- **The gate is ONE line in `useChat`'s inbound handler**: dropping the message there takes the log, unread badges, cue, mention notification and read-aloud with it. It sits AFTER the reaction branch, because reactions share the `chat` wire message but have their own toggle; gating at `subscribe` would silently kill them.

## History

- **History persists to `userData/chat-history.json`** (per room, LRU-capped, atomic writes, 2 MB budget) and survives room switches and restarts; toggle and clear it in Settings → Chat. **A room is written only once its saved log is back in the buffer**, because each save replaces the room's whole log: an earlier write erased its history, for good when the user left before the load returned. What arrives during the load joins after the restored log. The buffer reaches main once per 1.5 s window opened by its first change, and at once when the room is left, since each save costs main a stringify of the whole store.
- **Erasing stored logs empties the live buffer too** (the Clear button and turning persistence off alike), since the panel is the one place those messages are still on screen.

## Images

- **An image rides the chat message as METADATA only** (`{hash, mime, width, height, sizeBytes}`). The bytes are pulled peer-to-peer over `chat-image-fetch-*` and cached at `userData/chat-image-cache/<sha256>.<ext>`, so the relay carries ~100 bytes per image and the history file stays in budget.
- **Ingest re-encodes to a 1600px-long-edge WebP, except an animated GIF under 1 MB, which passes through byte-for-byte**, since a canvas re-encode keeps only the first frame. `ImageDecoder.tracks` detects animation; `createImageBitmap` cannot.
- **One image per message**: a composer staging N attachments sends N messages, which sender grouping shows as one post, and batching lives in the fetch instead (8 hashes per request, across messages).
- **Images render through the privileged `chickadee-img://` scheme**, so `src` is a plain string built from two primitives, there is no object-URL lifecycle, and `loading="lazy"` plus Chromium's image cache bound what stays decoded (a 1600x900 image is ~5.8 MB of RGBA). **`corsEnabled` is required in the scheme's privileges**: the inline image and lightbox set `crossOrigin="anonymous"` so "Copy image" gets an untainted canvas, and without it only those fail while the composer chip (no `crossOrigin`) keeps working, which misleads.
- **`.chat-img` is sized purely from an `--img-ar` custom property**, so the box is identical while loading and loaded and the log never shifts. Declined, unavailable and hidden images collapse to a one-line `.chat-img-line`; only the reader's click expands one, and the `<img>`'s `onLoad` calls `useChatScroll`'s `keepPinned` so a reader at the bottom stays there.
- **Auto-download fires on ARRIVAL**, not panel open, because only the poster can serve the image and they may leave. `chatImageDownload` (auto / on click / never) and a cache size + clear row are in Settings → Chat.
- **The sender's serve cap is GLOBAL, not per request**: one post reaches every peer at once, their debounce timers expire together, and a per-request cap meant one full-size send link per peer on the poster's uplink mid-call. `webrtc/pull.ts` holds it: a request waits for one of `CHAT_IMAGE_FETCH_CONCURRENCY` links, and past `CHAT_IMAGE_MAX_QUEUED_SERVES` it is declined `busy` rather than outlasting its requester's watchdog.
- **`useChatImages` is built once per mount**, like the shared-folder hooks, so `loadImage` and `stateFor` keep their identity across App's re-renders: ChatPanel builds every row's one actions object on `loadImage`, and a new `stateFor` means an image's state changed, which reaches only that image's row.
- **Restored history is probed, never re-pulled**; those rows offer **Load image**, which is what the 30-day cache TTL assumes.
- **The image cache keeps nothing** (a content cache with an empty kept set, `main/chatImageCache.ts`): images you sent age out and Clear takes them too, as Settings says, since there is no other copy anywhere.
- **`unavailable` means a fetch was ATTEMPTED and got nothing**, so its Retry is honest. Never-fetched images (restored history, a just-cleared cache) show `manual`.
- **The lightbox, with its own copy/save menu, is portaled to `document.body`** like `ChevronMenu`; rendered in place, its fixed backdrop is trapped in `.main`'s stacking context and paints beneath the sidebar.
- **A Space hosted by an older client drops images silently**: `main/localSignaling.ts` embeds the signaling server from the host's own bundle, so an older host strips `image` and discards an image-only message as empty text.

## Read-aloud (TTS)

- **`lib/tts.ts` + `lib/voices.ts` over Web Speech.** `speechSynthesis.speak()` self-queues, so messages serialize with no custom queue. In-flight utterances are held in a module-level `Set` until `onend`/`onerror`, or GC cuts playback off. The `voiceschanged` listener is attached once with an idempotent refresh, since voices load async.
- **`voicePreference` syncs a generic voice GROUP id, never a system voice name**; gender matching is heuristic (no gender field) plus a pitch shift.
- **The voice picker sets how OTHERS hear you**, gated by each listener's own `chatTtsEnabled`, so it stays enabled whatever your own read-aloud toggle says.
- **Every read-aloud goes through `speakChat` or `speakPresence`, which resolve all of its switches**, as `playCue` and `notify` do for cues and toasts, so no caller can speak past one: `chatTtsEnabled` with its own-message and focus rules, or `presenceTtsEnabled`, then Do Not Disturb. Under DND other people's messages and join/leave announcements stay silent, your own message and Settings → Test still speak, and going DND stops what is speaking.
