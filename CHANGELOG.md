# Changelog

User-facing notes for each release, newest first. Kept short on purpose: one
line per thing someone would actually notice.

The section for the current version is extracted at build time by
`scripts/release-notes.mjs` into the GitHub release body and `latest.yml`, which
is what the in-app update prompt shows. Draft a new section with `/patch-notes`,
then edit it before releasing.

## 0.6.4 — 2026-09-07

- Soundboard categories are now called groups, and each one can be switched on or off straight from the panel — your trigger keys and MIDI pads re-point at whatever is active. Turning on a group that does not fit switches off whatever it needs to, last group first, so swapping a full board is still one click.
- Sounds shared by other people arrive far faster and no longer stop syncing partway through a long session.
- A sound that has not arrived yet now says whether it is still downloading or is not coming, with a per-person progress count.

## 0.6.3 — 2026-09-05

- Settings is now a searchable, tabbed window: search any setting by name and jump straight to it.
- Added a My Profile tab gathering display name, avatar, accent color and custom status in one place.
- Settings can be exported to a JSON backup and imported again from the App tab.
- Microphone sensitivity now uses one consistent level meter everywhere it appears.

## 0.6.2 — 2026-09-04

- Soundboard icon picker gained search, so a glyph can be found by what it means rather than by scrolling.

## 0.6.1 — 2026-09-04

- Added the Soundboard side panel: trigger your own clips or the bundled presets, with per-clip sharing.
- Chat panel gained search, replies and a right-click menu.
- Video quality and upload limit became a single preset choice instead of two settings that could disagree.
- Audio and video quality settings now actually change what is sent — previously some only affected what was received.
- Space owners can set a space-wide UI accent color.
- The window remembers its size and position per monitor arrangement.
- The compact dock gained a live strip showing what you are sending and who holds the stage.
- Fixed renaming a Space discarding its owner, banner and accent color.
