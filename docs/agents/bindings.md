# Bindings: keys & MIDI

One binding registry and one dispatch for keyboard accelerators and MIDI notes.

## One registry, two adapters

- **Every binding resolves into ONE list, and every edge runs through ONE dispatch.** The action keys, the 25 soundboard positions and each soundboard group share one id space (`KeybindSettingKey` | `position:N` | `group:<id>`, minted and parsed by `lib/keybindConflicts.ts`). `lib/keyBindings.ts` resolves the keyboard half, `lib/midiBindings.ts` the note half, and `hooks/useKeybinds.ts` holds the dispatch both enter. A new bindable thing costs a row in App's action table and nothing in main, preload or the IPC table.
- **The keyboard adapter is two channels**: `chickadee:set-keybinds` (the whole list, a full replace) and `chickadee:keybind-edge` (`{id, edge}`).
- **Main matches accelerators and nothing else.** It reports a raw press and release and knows nothing of hold vs toggle; `useKeybinds`' dispatch applies the mode, read as each edge arrives, so a MIDI pad and a key mean the same thing and switching PTT to Toggle is not an IPC call. Main keeps only what only it can know: `isHeld`, which swallows OS key-repeat and collapses the two dispatch paths (uiohook and `before-input-event`) into one edge for a focused global binding.
- **The feature gate is one table both adapters read** (`lib/keyBindings.ts`): `collectKeyBindings` drops a gated accelerator and `gateKeybindNotes` blanks its note, so a key and a pad always agree about what is bound, and Settings' binding rows (`BindingRow`) grey out from the same table (a pad that still opened the hidden chat panel was the bug). `ttsStopKey` sits outside the table on purpose: presence announcements are read aloud with chat off, and cancelling them must stay reachable. `soundboardStopKey` and `soundboardMuteKey` (`SOUNDBOARD_SCOPED`) are the actions registered `global` only when `soundboardHotkeysGlobal` is on, since they belong with the soundboard's own keys.

## Keyboard accelerators

Bindings are multi-key accelerator strings (`Shift+F1`, `Alt+G`); a bare `'F1'` parses as zero modifiers (`parseAccelerator`). Matching is pure in `main/hotkeyLogic.ts`, shared by both dispatch paths. Four rules are load-bearing:

1. **A binding with NO modifiers ignores modifier state; one WITH modifiers requires them exactly** (`matchesModifiers`). Exact matching everywhere would break every bare PTT key the moment the user holds Shift to sprint or Ctrl to crouch. The asymmetry also keeps `Alt+G` from firing on `Ctrl+Alt+G`.
2. **Key-up is modifier-BLIND on both paths.** Releasing Shift before the base key is normal; an up-edge that demanded the modifier would never match, leave `isHeld` true and latch a hold-mode PTT open.
3. **Both loops fire EVERY matching entry** (two actions may share a key deliberately), so `selectMatchingHotkeys` drops bare-key entries whenever a modified one matches; otherwise `Shift+M` would also fire a binding on `M`.
4. **Capture reads the physical `e.code`, never `e.key`** (`lib/accelerator.ts`). `e.key` folds modifiers (Shift+2 arrives as `'@'`) and follows the keyboard layout, while both dispatch paths are physical. Numpad keys bind with NumLock in either state.

Shell-claimed combos (`Alt+F4`/`Alt+Tab`/`Alt+Space`, anything with Meta/Win) are refused at capture **with a visible reason on the button**: the hook only listens and never consumes a key, so binding `Alt+F4` would not stop it closing the app. One thing to verify by hand rather than assume: libuiohook's modifier mask surviving an Alt+Tab away mid-combo (a stuck mask can only affect modified bindings, by rule 1).

## Conflict warnings

- **Every binding editor warns about collisions through one view**, `lib/keybindConflicts.ts` (pure, unit-tested) over all action keys, positions and groups, read by `useKeybindConflicts` and surfaced through one optional `KeybindRow` prop, so every edit site inherits it. An action's one name is `KEYBIND_LABELS`: the warning, its clear button (`Clear Mute keybind`) and its MIDI titles all use it, in Settings and the bar popovers alike, so a screen reader and a warning never disagree on what a binding is called.
- **Two key bindings collide only when their accelerators are IDENTICAL.** `F5` and `Ctrl+F5` coexist by design (rule 3 above), and flagging them would train the user to ignore the warning.
- **It warns, never blocks**: sharing a key can be deliberate, and blocking would make swapping two bindings impossible without clearing one first.
- **Position vs position reports `shadowed`, not `both-fire`**: `resolveKeyBindings` dedupes first-wins, so the later one is dead ("Never fires: Soundboard position 1 already uses this key").
- **Duplicate MIDI notes use `findKeybindConflicts(entries, { singleWinner: true })`**: dispatch is one `Map` lookup, so only one binding per note can ever fire. `collectMidiEntries` emits in the same order `resolveNoteBindings` claims, so the warning agrees with the dispatch, and both share the label helpers. `useMidiConflicts` stays separate from `useKeybindConflicts` because one binding can collide on its key and its note independently. Every editor of a note shows its warning, since a pad that never fires gives no other sign; a soundboard position or group draws its `TriggerBinding` in ONE editor, the sounds manager's Positions view (Settings → Keybindings only links there), which carries the key's warning and the note's.

## MIDI

- **`midiEnabled` is the ONE MIDI switch**: it opens the device, and off, `useMidiTriggers` requests no access at all. Features get no MIDI gate of their own; to stop a pad, unbind its note. A per-feature gate only adds a state where a bound pad silently never fires, and the soundboard already has `soundboardEnabled` and `soundboardCustomEnabled`.
- **`resolveNoteBindings` (`lib/midiBindings.ts`, pure) folds action notes (`keybindMidiNotes`), position notes and group notes into ONE `Map<number, string>`** over the shared id space: actions beat groups beat positions, first-wins within each. The hook takes resolved ids, so a new binding kind costs it nothing.
- **`parseMidiMessage` reports RELEASES, including note-on velocity 0.** Many controllers (Launchpads included) never send note-off and use velocity 0 as the up edge; read as a press, every tap fires twice. Hold mode needs the up edge (a pedal held for push-to-talk). Soundboard positions and groups are toggle-only and ignore it.
- **Learning: one target, one control.** The armed target and the controller's status live in one store, `lib/midiLearn.ts`; `useMidiTriggers` reads the target as each message lands and binds the note itself, and `components/settings/MidiLearnControl.tsx` is the only Learn/Clear control. An ACTION binding's control reads and writes `keybindMidiNotes` itself; positions and groups pass theirs through `TriggerBinding`, since their settings are shaped differently. Learning captures on the DOWN edge only, so lifting off the pad cannot rebind whatever is armed next.
- **Note 0 is falsy**: every "is it bound" check tests `null` AND `undefined`.
- **Web MIDI needs `'midiSysex'` in `GRANTED_PERMISSIONS`** (`main/index.ts`, deny-by-default): Chromium requests that string even for `sysex: false`, and without it `requestMIDIAccess` fails `NotAllowedError`. Keep `'midi'` too: `permissions.query({name:'midi'})` asks for it through the check handler.
- **MIDI is not keyboard input**: no focus handling, no typing guard, works while a game is focused, collides with nothing the OS binds. The hook resolves its note map from the settings itself, attaches to every input, re-attaches on `onstatechange` for hot-plug, and reads the map and the learn target live, so no press is dropped while Settings is being edited.
