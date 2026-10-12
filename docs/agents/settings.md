# Settings

The settings store, adding a setting, Settings rows and search, and the reset, export and migration rules.

## The store

- **One subscribable store, keyed by `PersistedSettings` key** (`lib/settings.ts`): `readSetting`/`writeSetting`/`subscribeSetting`, `writeSettings` for a batch in one save (Reset, Import), and `onSettingChange` for setting effects. Missing or invalid keys fall back to `defaultSettings()`. Every write funnels through `persist()`.
- **Components read `useSetting('key')`** (`[value, set]`), so a write re-renders only the components reading that key; code outside a component calls `readSetting`. **A hook App calls reads a setting it only consults in a callback, timer or interval with `readSetting` when it runs**, because a `useSetting` inside such a hook re-renders App: a dragged slider would render the whole shell on every step. `store` is an older surface over the same cache: its keyed-map accessors do real work, the plain mirrors are kept only for their remaining callers, and new code adds no mirror.
- **A value App shows is read from the store, never seeded into `useState`**, because a seeded copy is exactly what Reset and Import write past. The deliberate exception: the launch preferences Start muted / Start deafened.
- **A text value edited in place drafts through `useDraft` (`hooks/useDraft.ts`)**: the field shows the stored value until the first keystroke, Enter or blur commits the trimmed draft only when it changed (an empty one reverts unless the field allows empty, and a `validate` message keeps a refused draft on screen), and Escape reverts without reaching the window's Escape listeners. It follows the store until you type because a draft seeded once is written back over a change made elsewhere (Import, a rename from the wire, a status expiring) on the next blur. A dragged panel width, split ratio or sidebar scale is the layout module's draft (`lib/panelLayout.ts`), read in place of the setting until release, so a drag saves once.
- **A value derived from settings that two leaves both show lives in a hook both call** (`useSoundboardTileSlots`, `usePositionColors`, `useSoundboardBindings`), never in an App prop: the soundboard panel and its Settings tab each read it.

## Adding a setting

Five places; leaving out any of the first four fails the build or the suite:

1. The key and its default in `packages/shared/src/settings.ts`.
2. A `SETTING_RESET_POLICY` entry, `reset` or `preserve`, in the same file. It is a total `Record<keyof PersistedSettings, …>` and `resetSettingsPatch()` derives Reset-to-defaults from it, so a hand-maintained reset list cannot silently skip keys.
3. Its Settings row in `components/settings/settingsRows.ts` (below), which makes it findable; or, for a key nothing in Settings changes (view state, per-peer data, window geometry, anything edited outside Settings), an `UNSEARCHABLE_SETTINGS` entry beside the rows. The suite fails a key that is neither, and one that is both.
4. A `SETTING_EXPORT_POLICY` entry, `export` or `skip`, in the shared file. A third map because export answers a different question than reset (`peerVolumes` is preserved and exports; `userId` is preserved and never travels). `skip` covers identity, anything bound to this machine (device ids, window geometry, the download folder), transient view state and connection hints.
5. The control itself, in its tab: its declared Settings row (below), which reads and writes the setting itself.

**App.tsx needs no step**: tabs read the store, so a new setting needs no value prop, `onChange` prop or mirror in App.

**What a write must do beyond persisting is a setting effect**, registered with `onSettingChange` and run by `persist()` after any write that changes the key, so every writer (either of two controls, Reset, Import) gets it. A handler beside one control is skipped by every other writer: that is how a mic picked from the control bar was once saved without the live mic switching. Register the effect where what it needs lives:

- module scope when no hook is involved (`lib/settings.ts` erases stored chat logs, saved geometry or recent statuses when their switch turns off; `lib/tts.ts` stops speech when read-aloud turns off or DND turns on);
- App or a hook when it needs a hook's object (`useLocalMedia` applies the four mic settings to the live mic; `useChat` empties the live buffers when history turns off, and clears the panel's badge when the panel opens);
- main's save handler when main applies it (`uiScale`, `launchOnStartup`, `alwaysOnTop`), with no invoke channel of its own.

## Settings rows

- **Every row a Settings tab draws is declared once in `components/settings/settingsRows.ts`** (`ROWS`: label, hint, tab, section) and drawn with `row={ROWS.id}`; each section is drawn as one card (`<SettingsCard id="section-…">`) or one card tab (`<SettingsCardTab id="section-…">`), and the cards' titles and the sidebar read the same `SECTIONS`, listed in page order. The id must stay a literal JSX string, because the suite finds sections by scanning tab sources for `id="section-…"`. A second copy of a row's text drifts from the first, so there is none: a row shown in two tabs (the keybinds, their modes, the global trigger toggle, the MIDI switch) shares one declaration, homed in the tab search lands on. Each declaration carries its own `id`, so a row that is all one setting reads the rest from it: `ToggleRow`, `SegmentedRow`, `SelectRow` and `SliderRow` read and write that setting (`row={ROWS.noiseSuppression}` is the whole call; `SelectRow` and `SegmentedRow` options are typed to the setting's value, numbers included, and `SliderRow` takes its default label from `DEFAULTS`); `BindingRow` (`row={ROWS.muteKey}`) takes the key, both conflict warnings and the MIDI note from `row.id`, and `SfxCueRow` (`row={ROWS.sfxChatEnabled}`) its toggle, its custom-sound slot (`SETTING_TO_SLOT`, the inverse of `lib/sfx.ts`' `SLOT_TO_SETTING`) and that slot's choose/preview/reset. Each one's type admits only its own kind of row, so a row cannot pair one action's label with another's setting. A control bound to anything else (a room or Space record, a preset, local state, a value another setting can force) composes `SettingsRow` with the bare control.
- **A row's id is the setting it changes**, or names what it does when it changes none (`resetSettings`, `doNotDisturb`); `keys` lists any further settings it changes. Search coverage follows from these, so a key a row changes needs no other bookkeeping.
- **`hint` is the row's own description.** A tab passes `hint` (rarely `label`) only where state replaces it or adds a live value ("Currently 14px"). Rows that list items (positions, groups, Spaces) or show only in a passing state keep their text inline.
- **Settings search reads the declarations**: every row, under the label the page shows, plus each section that declares `keywords`, which is only for a composite control no row covers (the sound catalog, trigger positions, sound groups, custom status, built-in shortcuts); such a section also claims the keys its control changes. It ranks label matches, then `keywords` (search-only words: a name the row used to go by, slang), then hints, and shows six. Because it matches the text on screen, a reworded hint needs no second edit. A result jumps to its row, or to its section when the row is not on screen (see deployment.md's jump bullet).
- **`settingsRows.test.ts` fails** a key neither changed by a declaration nor listed as unsearchable, a declaration its tab no longer draws, a section a tab no longer draws or draws out of order, and a row whose section belongs to another tab. Its landing table pins where key searches must keep taking people.

## Reset and export policy

- **`preserve` means "a reset must not destroy this"**: identity (`userId`, name, avatar, accent), the user's Spaces, authored content (custom emojis, recent statuses), per-person data (peer volumes, the auto-accept trust list), and window geometry, which Settings → System resets with its own "Reset layout & sizes" control.
- **`spaces` exports with every `identityToken` (and `pending`) stripped, and an import merges by id with the LOCAL record winning**: replacing it would re-mint a token against the server's existing binding and deny the user their own Space until that server restarts. **An export keeps each Space's `spaceKey`** (an import only when it is shaped like one), so a backup holds the Space keys and a restored Space still decrypts its chat.

## Migrations

- **Write no migration while the users are one test group that updates together**: assume everyone runs the latest build. When one is needed again:
- **A settings migration lives in `main/settings.ts` and reads the RAW parsed file.** `loadSettings()` returns `{...defaultSettings(), ...stored}`, so the renderer cannot tell "never written" from "written as the default" and a renderer-side `cache.newKey ?? cache.oldKey` silently never fires. Check `'key' in stored` on the raw object.
- **Plan its retirement up front: two releases, not one.** `loadSettings` persists only on the first `userId` mint, so a migrated value is saved with the next unrelated write (`captureBounds` fires on any window move). A store persisted only on user edit (the soundboard manifest) needs an explicit write-back on load, or the old shape survives on a machine nobody touches; `loadManifest` keeps that write-back for the next normalization. Remove the migration one release after the write-back ships.
