# UI & design system

Renderer components and menus, the Blaze design system, accents and color pickers, container queries, motion, floating particles, and the cue and toast gates. The sidebar and Space switcher are [spaces.md](spaces.md); window geometry and side panels are [electron-shell.md](electron-shell.md).

## Shell and components

- **Three zones under a title bar**: sidebar, an adaptive stage (Voice Lounge / Gallery / Theater, [media.md](media.md)) and the control bar, plus up to two side panels (chat, soundboard) docked right of the stage.
- **`TitleBar`** is the drag region. Its brand button (`Logo` + wordmark, `.title-bar__brand`) opens `AboutModal`. The side-panel toggles share one `panelToggle` helper and are icon-only `.title-bar__toggle-btn`s in both modes, since the bar centres the brand absolutely.
- **`ParticipantTile`** is a thin shell over `hooks/usePeerAudioGraph.ts` plus the hover `TileVolumeControl`; `ScreenView` is the stage presentation. `ChatPanel` and `SoundboardPanel` are siblings in `.content-area`, both resized through `hooks/useDividerDrag.ts`, which yields raw pointer deltas: a panel divider moves two quantities at once, so the caller needs the delta and its own start values.
- **Anchored popovers share `ChevronMenu`**: backdrop and viewport-clamped positioning, `placement` above (the default, for control-bar popovers), below or left. `AudioDeviceMenu`, `InputModeMenu`, `VideoMenu`, `ReactionPopover` and `EmojiPickerPopover` use it and host the inline `KeybindControl`/`KeybindRow` for PTT/Mute/Deafen.
- **Right-click menus share `ContextMenu`**: backdrop, viewport clamping, Escape, and Arrow/Home/End roving focus, plus `MenuSwitchItem`, an on/off row that leaves the menu open (so its caller passes live state). Consumers: `RoomContextMenu`, `SpaceContextMenu`, `UserContextMenu`, `MessageContextMenu`, the chat lightbox's menu.
- **`contextMenuAnchor(e)` handles Shift+F10 and the Menu key**: those fire a real `contextmenu` with meaningless coordinates, so it tests whether the point lies INSIDE the element it fired on and otherwise anchors to that element's bottom-left, rather than sniffing for a keyboard event.
- **Rows are not focusable, by decision.** Only `SpaceGridCard` and `RoomRow` take focus; `FriendRow`/`ParticipantTile`/`ChatMessageRow` are a `div`/`li`, and a focused control inside one still bubbles a context menu to it. A roving tabindex is rejected: the bare-key window handlers (`/` in App, `f`/`F11` in `useFillScreen`) guard only with `isTextEntryTarget`, which recognises inputs, so a focused row would be hijacked, and `lib/chatSearch.ts` assumes focus goes to `body`.
- **`.tile__spotlight`/`.tile__leave` surface on `:focus-visible`** with an INSET ring (a tile clips inside the scrolling `.filmstrip`), so a keyboard user never lands on an invisible button.
- **`SettingsModal` is a shell**: its tabs, primitives and the row declarations search reads (`settingsRows.ts`) live in `components/settings/`, and `settingsRows.test.ts` asserts the `*Tab.tsx` files on disk against the tabs `TAB_LABELS` names, so a new tab fails the suite until it is named there. A tab reads what it shows from the stores (settings, presence, `lib/midiLearn.ts`, `lib/customSfx.ts`); the modal passes only what App alone holds: device lists, camera state and two resets. It opens from the sidebar cog or About's Settings button. `SpaceSettingsModal` (General / Moderation / Connection) lives in `components/spaceSettings/`.
- **`AboutModal`** is a tabbed `SettingsShell` (About, Help, Legal Information) reached from the title-bar brand; it hosts the manual update check and renders `LEGAL_NOTICES` (`lib/legalNotices.ts`).
- **`getAppVersion()` (`lib/appInfo.ts`) is the one read of `window.chickadee?.appVersion`** and falls back to `'unknown'`, never a hardcoded version: reaching the fallback means the bridge is broken. The preload's config fallback passes `appVersion: ''` for the same reason, since any truthy stub would display a wrong version as real.
- **Every shell overlay is one row in `lib/overlays.ts`**, and App fills one `OpenOverlays` record, typed so no row can be left out; the compact dock's widening ([electron-shell.md](electron-shell.md)) and `escapeReserved` (Escape, F, F11 and `/` belong to the open overlay, not the shell) derive from it. `useControlBarMenus` holds ONE open popover (a chevron menu or the reaction popover) and its anchor, so opening one replaces the other, plus the reaction auto-close timeout; the toasts center on that anchor. Leaving the room closes it, since the bar exists only in a room, and so does Escape, which the open popover reserves from the shell.

## Design system ("Blaze")

- **Compose primitives, use tokens, never hardcode.** Dark theme: Almost Black `#070D0D` canvas + Blaze Orange `#FF6700`; light: the same signature on warm paper.
- **Surfaces are a 4-step shade ladder**: `--bg` (stage canvas, recessed input wells) < `--panel` (shell chrome: title bar and sidebar read as ONE frame; the control bar is a floating `--panel` pill on the `--bg` canvas, docked and in fill screen alike, with no shadow) < `--card` (in-shell floats: tiles, chat panel, banner card, self footer card) < `--float` (menus, popovers, modals, settings, toasts, transfer cards). Shell regions separate by **shade only, never hairlines**; `--border` is for form controls inside surfaces; shadows assist floating overlays.
- **Tokens in `theme.css` are visual primitives, never location-named**: radius `--r-1/2` (4/12px), spacing `--s-1..6` (4px steps), type `--fs-1..4`, weight `--fw-1/2`, line-height `--lh-1/2` (1.25 UI / 1.5 reading), `--veil-1/2` (hover/active overlays, stronger in dark), `--sh-1/2`, `--dur-1/2`/`--ease`, `--danger-bg`/`--danger-fg`, and the overlay scale `--z-dropdown/modal/nested/tooltip`.
- **Radius roles**: `r-1` for interactive controls and inline elements (room and user rows included), `r-2` for floating surfaces and media/avatars, `50%` only for dots and knobs. `.ctx-menu` overrides `.menu-surface` back to `r-1`, because a cursor-anchored menu reads as attached to what was clicked, while a popover off a control keeps the card corner. The 48px controls of the bottom band, the sidebar footer's (2x2 grid, leave button, in-room cog) and the control bar's, take the self avatar's `r-2`, so the band reads as matching blocks. A button off `r-1` restates its radius on `:focus-visible`, since the global focus rule sets `r-1`.
- **Accent tokens**: `--accent-ink` is the accent as text or focus ink (raw `--orange` in dark, burnt orange in light, where `#FF6700` fails on paper); fills and hover borders use raw `--orange`. `--active-bg`/`--active-text` are solid blaze with `--on-accent` ink in BOTH themes, and `--on-accent` is `#070D0D` everywhere (white on `#FF6700` is 2.9:1). `--danger-fg` is label ink on danger tints (raw `--red` fails contrast there).
- **Over live video and photos use the theme-invariant media tokens** `--media`/`--on-media`/`--scrim-media(-2)`, never raw `#000`/`#fff`.
- **No `backdrop-filter`** (it re-rasterizes per frame over live video): overlays are near-opaque `color-mix()` surfaces + `--sh-1`. The one element `filter: blur` (the banner name pill) is documented in place.
- **Animate only `transform`/`opacity`** (plus cheap color properties), never layout; the volume-pill and room-bar "grows" are discrete snaps with compositor fades. Every transition names explicit properties with `--ease`, never `transition: all`. Menus, popovers and chat share the `@keyframes popIn` entrance.
- **`styles.css` primitives**: `.btn` (`--primary`/`--ghost`/`--danger`/`--danger-soft`/`--block`), `.icon-btn`, `.input`, `.label`, `.backdrop` (`--scrim`), `.menu-surface` (`--frosted`), `.avatar`. Stack a primitive plus a thin residual class for structural props; prefer `color-mix()` from one base. Specialized buttons stay bespoke (`.ctrl-btn`, `.pill`, `.send-btn`, `.room-row__mini-btn`, `.winctl__btn`).
- **Avatars are rounded squares** (`.avatar` `--sm` 24 / base 48 / `--lg` 96px, radius `--r-1`/`--r-2`) with `--on-accent` initials.
- **A disabled control keeps the arrow cursor, never `not-allowed`**: the reason goes in its tooltip, and a refused room click flashes whatever refused it.
- **`--accent`/`--accent-glow` inside `.tile*` are runtime vars injected by `ParticipantTile`**, not theme tokens. The 8-color identity palette (blaze first, `SELF_COLOR`) lives in `lib/userColors.ts`, and `userColor()` hashes over it.
- **Boost sliders restyle the native range** (`-webkit-` only): `SettingsSlider` paints a two-tone track (orange to the boost threshold, red beyond) with `--fill`/`--boost`, replacing `accent-color`. The room menu and per-tile sliders use a whole-bar `accentColor` that turns orange above 100%.
- **Room icons** are SVGs in `assets/room-icons/`, loaded by `import.meta.glob` (`query: '?raw'`) in `RoomIcon.tsx`, inlined with `dangerouslySetInnerHTML` (the one use) and styled `fill: currentColor !important`; `RoomIconPicker.tsx` lists them with a search filter.
- **The logo** (`assets/chickadee-logo.svg`) renders through `Logo.tsx` and is rasterized for the tray by `lib/trayIcon.ts`.

## UI accent

- **Users pick their own UI accent** (Settings → User Interface) or "Use Space's UI Accent Color"; a Space Owner sets the Space's in Space Settings. `--on-accent` and `--accent-ink` adapt automatically.
- **The Space's accent styles the SHELL only; Settings always wears the user's own** (`.accent-scope` on its backdrop re-declares `--orange`/`--on-accent`), so the two are independent: picking a personal color leaves "Use Space's" on.
- **`.accent-scope` must re-derive every token `:root` derives from the accent** (`--active-bg`, `--active-text`, dark `--accent-ink`): a custom property's `var()` is resolved where it is DECLARED, so descendants inherit an already-resolved value.

## Color picker

**Every color picker is `components/ColorPicker.tsx`** (user accent, UI accent, Space UI accent, soundboard clip tint): a preset row over the user's remembered picks, ONE shared list (`customColors`, `MAX_CUSTOM_COLORS` 8) so a color mixed anywhere is one click away everywhere. The OS color chooser makes it fragile; these rules hold it together:

- **The add slot IS the new swatch while it is being mixed**: the chooser fires `input` continuously, the draft fills that slot in place, and it graduates into a saved swatch only when the mix ends.
- **A mix ends on a press anywhere but the add slot, or the window regaining focus**, never on the input's `change`: Chromium fires `change` on every mouse-up inside the chooser, which would save a swatch per drag stroke and, at the cap, unmount the `<input>` the open dialog belongs to. Chromium's chooser is an in-process popup that leaves the window focused, so the press is the usual signal; focus covers hosts where it is a real modal. Pressing the slot itself resumes the same draft, since graduating there could unmount the input before the chooser opens.
- **While a draft is held, ONLY attributes on the add slot may change**: the chooser is anchored to that box, so removing the `+` text node or dropping `--custom` closes it on the first click inside.
- **Random lives inside the picker** (it mixes a color, so it remembers one, keeping the picker the single writer). Below the cap it appends; at the cap it overwrites the LAST swatch (`rememberRandomColor`). The add slot never evicts: at the cap it hides.
- **`onDraft` is for the one caller whose commit unmounts the picker** (`SoundboardColorPicker` closes on pick): committing live there would let the first twitch of the wheel win.
- **A saved swatch re-mixes on double-click**, recoloring in place and saving over itself on close. It carries its OWN `<input>` in its own box: `showPicker()` anchors to the box from the LAST layout (`PixelSnappedBoundingBox`), so a shared input moved into place would open the chooser where it sat before. The swatch is keyed on the saved color, not the draft (the attributes-only rule), and a re-mix ends on any press.

## Container queries

**Small sizes are container queries, never resize listeners.** `.chat-panel` (`chat`), `.room` (`room`, a wrapper because a query cannot style its own container), `.grid > .tile` (`tile`) and `.screen` (`stage`) each answer to their own size, so a surface adapts the same whether a small window, an open panel or a divider drag squeezed it. Full view must work down to 760x520 at every UI Scale, and the sidebar cap makes that the worst case, so thresholds are tuned there.

- **Room column breakpoints are tied to the small-tile width (under 144px)**, because a column switch widens every tile at once: two people stack at 336px while side-by-side tiles are still large; 5-8 drop to 2 columns at 308px, where 2-column tiles are already small. A switch between small and large makes avatars shrink and grow back mid-drag; change one number and re-check the other at every people count.
- **Height tiers**: small is under 176px tall (the name leaves the tile); a separate under-248px "short" tier keeps the 96px avatar, trades the status line for its emoji and gives the name the status line's gutters.
- **Small tiles snap to a 48px avatar and move per-person volume to the right-click menu**; a narrow chat panel switches to one compact layout; a narrow stage's buttons go icon-only.
- **A query adds no specificity**: its block goes AFTER every base rule it overrides, and a (0,2,0) base rule such as `.tile--video .tile__status` still wins.
- **`container-type` makes the element the containing block for `position: fixed` descendants**, so `ChatPanel` portals `MessageContextMenu`. Portaling the shared `ContextMenu` instead would break `SpaceContextMenu`, whose backdrop must stay inside `SpaceSwitcher`'s container.
- **A wrapping flex row breaks BEFORE it shrinks**, so a truncating name beside a badge needs a grid (compact `.chat-msg__head`).
- **The compact chat query is in `em`** against the panel's `font-size: var(--chat-text)`, so it scales with the chat text size; a zero-specificity `:where(.chat-panel) > *` reset gives children back their inherited size.
- **The composer sizes itself with `field-sizing: content`**, which sizes an EMPTY field from its placeholder, so `:placeholder-shown` unwraps and clips it (or a narrow input grows a second line for "Message…").
- **Grid tracks use `minmax(min(72px, 100%), 1fr)`** (the soundboard), since a fixed minimum wider than the panel grows a horizontal scrollbar.

## Motion

- **`motionPreference` (`'system' | 'full' | 'reduced'`, Settings → UI) is resolved in JS** by an App effect against `matchMedia('(prefers-reduced-motion: reduce)')`, written to `<html data-motion>` as `full`/`reduced`, with a live listener while on `system`. CSS has ONE `[data-motion='reduced']` block and no `@media (prefers-reduced-motion)`.
- **Animations consume `--motion-*` tokens**: `--motion-rise`/`--motion-sway` are keyframe NAMES; `--motion-pop-y`/`--motion-pop-s` are `popIn`'s offsets and `--motion-flash-s` is `refusedFlash`'s pop, so every menu keeps its fade and loses its travel with no call-site change; `--motion-sway-hint` drops `will-change` to `auto` so reduced motion promotes no idle layers.
- **Set a keyframe name as an `animation-name` LONGHAND after the shorthand**, never inside it: `none` is valid for both `animation-name` and `animation-fill-mode`, so `animation: none <time> ease forwards` parses as `fill-mode: none` + `name: forwards` and silently loses the fill mode.
- **Headless Chromium reports `prefers-reduced-motion: reduce` by default**, so a headless CSS harness sees the reduced path unless overridden.

## Performance

- **Nothing animates continuously.** Everything animated is one-shot (`popIn`, `modalIn`, `arrivePulse`, `refusedFlash`, the floats); indicators are static (the speaking cue). App toggles `.app--unfocused` on the root and no CSS uses it today, by design: it is the gate for a future continuous animation, which must animate `transform`/`opacity` and add its `.app--unfocused` rule in the same change.
- **`useWindowFocus` tracks `windowFocused` (window focus/blur) and `windowVisible`** (video-decode gating), plus the on-focus read-aloud cancel. Use window focus/blur or main's `isMinimized()`, never `document.hidden`, which does not flip when the Electron window is merely minimized. `windowFocused` also drives the status-expiry re-check, OS notifications, clearing the chat taskbar badge and main's mirror.

## Floating particles

Chat reactions (an emoji) and soundboard notes (♪) share one system: `hooks/useFloatParticles.ts`, one list, one render site in App, one `MAX_FLOATS` budget (30, drop-oldest), since what is bounded is animated compositor layers. The kinds differ only in glyph, size and color.

- **Two layers per particle**: `.float-reaction` animates the `translateX` sway, `.float-reaction__inner` the rise/scale/spin/fade; one element holds only one `transform` animation.
- **Geometry is measured ONCE per particle** (the pure `planFloat` in `lib/floatReactions.ts`, from one `getBoundingClientRect`) and passed as `--fr-*` custom properties; no JS runs in the animation loop.
- **Opacity holds at 1 until 70% of the life**; a fade across the whole travel reads as gone by the midpoint.
- **Peak scale ~1.18**; size comes from the base `font-size`, since a large scale grows the layer's raster area.
- **Particles anchor to the sender's AVATAR** (`data-reaction-anchor` inside the `data-peer-id` tile; `'self'` for the local one), not the tile box, which can reach the top of the shell. `planFloat` drops the spawn point when headroom is short of `MIN_RISE`, since the shell clips (`overflow: hidden`).
- **Legibility over video is a dark contact `text-shadow`** (`--scrim-media-2`), never `filter: drop-shadow`, which re-rasterizes per frame under a scale animation. A reaction has no accent halo (the avatar already attributes it); a note, being pure color, adds `--fr-glow` (`.float-reaction--note`). `--fr-color`/`--fr-glow` are injected only for notes.
- **Nothing spawns while minimized.**
- **Reduced motion KEEPS the rise** (`floatUpCalm`) and drops only sway, spin and overshoot; a motionless fade reads as broken.

## Cues and toasts

- **`playCue(cue)` (`lib/sfx.ts`) is the one cue gate**: it resolves the master toggle, the cue's group toggle (`CUE_TO_SLOT`/`SLOT_TO_SETTING`), Do Not Disturb and the volume, so callers name a cue and nothing else. It returns whether it played (the presence cue's anti-overlap window uses that). Cue recipes are declarative, played by one `playTone` synth.
- **DND silences a SUBSET (`DND_SILENCED_SLOTS`)**: what other people cause (`join`, `leave`, `chat`, `spotlight`, `screenShare`, `transfer`, `sharedFolder`). Read-aloud draws the same line ([chat.md](chat.md)). The user's own presses stay audible (`mute`, `deafen`, `transmit`, `muteOther`), as do `moderation` and `connection`: the mute cue is the only feedback a press gets in the compact dock.
- **`playSfx(cue, volume)` is the unconditional primitive**, for the two callers that must bypass the gate: auditioning a custom sound while its group is off, and the speaker test.
- **`lib/sfxTriggers.ts` decides WHICH cue an edge implies**, never whether it plays; `useSfxEvents` wires it. The enabled flags stay in `playCue`.
- **`notify(kind, title, body)` (`lib/notify.ts`) is the one OS-toast gate**: it resolves DND, then the kind's own switch via `NOTIFY_SETTING` (`mention`/`transfer`/`presence`/`shared-folder` → `notifyMentions`/`notifyTransfers`/`presenceNotifyEnabled`/`notifySharedFolder`), and returns whether it showed. Focus is the CALLER's call, since only it knows whether its in-app cue is visible. Toasts need `'notifications'` in main's `GRANTED_PERMISSIONS`.
- **`showToast(text, { info, ms })` (`lib/toasts.ts`) is the one in-app toast list**, rendered by `components/Toasts.tsx` beside the connection toast. Identical text restarts its timer, at most 3 show, and a toast is never dismissed early: a retry or a leave lets the old one expire. OS toasts are `notify`.
- **Settings → Notifications holds every OS toast, the taskbar badge, the arrival highlight and read-aloud**, and states what DND is silencing right now; Sound Effects holds only the sounds. Unread chat raises taskbar badges and desktop notifications while unfocused.
