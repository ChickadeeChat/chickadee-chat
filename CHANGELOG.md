# Changelog

User-facing notes for each release, newest first. Kept short on purpose: one
line per thing someone would actually notice.

The section for the current version is extracted at build time by
`scripts/release-notes.mjs` into `latest.yml`, which is what the in-app update
prompt shows. Draft a new section with `/patch-notes`,
then edit it before releasing.

## 0.16.2 - 2026-12-28

- Corner styles are now named Square, Slight, Soft and Round, from least to most rounded.
- Round tiles have gentler corners, and the control bar is a full capsule in that style.
- Add sound now sits in the soundboard's search row.
- A panel's search now folds back with an arrow instead of a close button.
- Security updates for the app's browser engine and for hosting a Space from your PC.
- Fixed an update sometimes downloading twice when the one before it was never installed.

## 0.16.1 - 2026-12-17

- Fixed a file offer sometimes arriving twice, or starting after its sender cancelled it.
- Fixed a damaged entry in saved settings breaking every incoming file offer.
- Fixed a chat image sometimes staying an empty box after clearing chat.
- Space settings no longer labels the backup server list with Add when no server can be added.
- The room settings cog sits centered in dense sidebar rows.
- Soundboard group chips no longer cover the panel's edge line.
- When the app stops responding, its log now records where it froze.

## 0.16.0 - 2026-12-13

- A new Void theme paints true black for OLED screens.
- A new Square corner style squares off everything, and Round now makes buttons and avatars fully round.
- Sidebar room rows no longer show an orange bar on hover or for the current room.
- Fixed Check for Updates during or after a download hiding the update, or offering Download now instead of Restart & Update.

## 0.15.2 - 2026-12-12

- During a call, About offers Download now for a waiting update instead of holding it until you leave the room.

## 0.15.1 - 2026-12-12

- Fixed the shared folder accepting an app data folder reached through a shortcut-like folder link, on PCs whose folder paths use short names.

## 0.15.0 - 2026-12-12

- The theme can follow Windows, and new Corner style, Font, Chat density and Sidebar density settings tune the look.
- The Day theme is now one cool blue-grey like Night, and names in people's colours stay readable on it.
- Red is now crimson, so a muted mic no longer looks like the orange accent.
- The update card's See changes opens the release notes in About instead of listing them on the card.
- Kicking or banning someone takes them out of the room at once, not up to 30 seconds later.
- The MIDI status names each connected port and shows the last button pressed, including ones that can't be bound.
- Fixed soundboard clips sometimes losing their sound file.
- Fixed a Community Space briefly showing as Custom, and a backup host naming itself instead of This PC.
- Exported soundboard clips now carry Windows' downloaded-file mark, like every other received file.

## 0.14.0 - 2026-12-08

- The stage can pop out into its own window, shaped to the video, which follows whoever holds the stage.
- Switch the shared screen or window without stopping the share, and run a camera and a share at once, each with its own stop on the video button.
- Space owners can pin a note above Space chat; it folds to a chip that lights up when the note changes.
- New Playing status (Settings > My profile) shows the game you're playing, off by default.
- Each person's right-click menu shows their ping and loss, and their tile warns when the connection is weak.
- Deafen now mutes your mic too, and talking into a muted mic warns you, optionally with a Windows notification that can unmute.
- Mute and Deafen are on the taskbar thumbnail, and the tray icon shows when you're muted or deafened.
- Updates now download in the background outside calls, and the update card waits until you leave the room.
- Clicking an invite link or copying an invite code fills in Join, and clicking a mention or whisper notification opens its conversation.
- Calls now survive a brief drop of the server connection, and fixed a camera or share sometimes never starting after a connection hiccup.

## 0.13.1 - 2026-12-01

- Sounds added from the soundboard panel now land active in its top active group, and dropping files on the panel works.
- Other people's tiles show a More button on hover that opens their user menu.
- New Host only setting (Settings > App): a hosting PC starts at login without a window, keeps hosting from the tray, stays awake, and installs updates on its own.
- Space Settings can now make any granted backup host the primary.
- A hosting PC now tells members its new address even with its window closed, and retries every minute until a server accepts it.
- Problem reports now say when reporting is closed and point to GitHub issues, instead of asking you to try again later.
- Fixed a hosted Space's rooms, owner and backup hosts going stale after a restart when its window had been open.

## 0.13.0 - 2026-11-28

- Updates and the voice pack now come from Chickadee Chat's public GitHub page.
- Invite's new arrow copies a ready-to-send invite message with a link to the download page, and pasting that whole message into Join works.
- About now credits the Chickadee Chat contributors and links the public source code, where issues and security problems can be reported.
- On a camera-only tile, Stop watching now appears when you hover it.
- Fixed the status emoji picker running off the top of the window.
- Fixed the server picker in Space Settings being narrower than the other settings.

## 0.12.1 - 2026-11-27

- Fixed Chickadee sometimes not reopening by itself after Restart & Update.

## 0.12.0 - 2026-11-27

- The app no longer comes with a built-in server: every Space is hosted on a PC or names its own server, an invite code that names none is refused, and sealed rolls no longer show a verified mark.
- Restart & Update is faster and shows an "Updating Chickadee Chat" toast while the update installs.
- Banning, unbanning, the Space switches and backup host changes now say why they were not saved instead of silently snapping back.
- A sounding soundboard clip now stops when you turn the soundboard off, mute its sender, change rooms, or a moderator switches the room's soundboard off.
- Fixed synced soundboard clips staying dim until Clear synced sounds after a reconnect, a busy or refused peer, or an owner sharing a clip again.
- Fixed soundboard clips, chat images and shared folder files stalling for up to 90 seconds when the other person left or reconnected mid-transfer.
- Fixed a locked Space briefly letting newcomers in after its lock was carried over from another server.
- A PC hosting a Space now stays responsive, and keeps its log readable, when one address floods it with connections.
- The owner of a Space restored from a backup without a server is now pointed at Where it lives in Space Settings.

## 0.11.0 - 2026-11-19

- Creating or moving a Space can now use a server from the community list under Community.
- The soundboard can add a sound from its panel header, a bank's chip menu and a group's right-click menu.
- Fixed a locked Space turning everyone away when its main server came back after an outage.
- Fixed members joining a Space hosted on a PC sometimes showing the wrong mic, camera or screen share state for the whole session.
- Closed a way for a kicked or banned member to keep their audio and video flowing for up to 90 seconds.
- Bans and the Space lock now survive a change of owner, and a moved Space keeps its backup hosts.
- The join secret field no longer shows for a Space hosted on a PC, and the Reachability status stays on one line while checking.

## 0.10.1 - 2026-11-18

- The owner of a Space hosted on their PC can let members back it up from Space Settings → Connection, so the Space keeps running on a member's PC while the owner's is away.
- When the main host comes back, a call on a backup host moves back to it together, and rooms and Space edits wait until it does.
- A call now carries on through a switch to another signaling host, instead of every connection rebuilding.
- A host restarting, for instance to install an update, no longer splits the group onto a backup host.
- Bans and Space switches are now signed by the owner, so a server or backup host cannot undo them.
- Restart & Update now installs silently and reopens Chickadee on its own, updates download much less, and a dismissed update can be reopened from a green arrow in the title bar.

## 0.10.0 - 2026-11-18

- A Space can now be hosted on your own PC: Chickadee opens a router port, tells you whether friends can reach you, and keeps the Space running from the tray when you close the window.
- Space Settings has a Connection tab where you choose where a Space lives (this PC, the community server or a custom server) and see its connection status, and members follow the switch on their own.
- Everyone needs this version to call each other, and a Space on a self-hosted signaling server needs that server updated first.
- Every join is now proven with your own identity key, and a Space's ownership hand-overs and moves are signed by its owner, so nobody can pose as you or take over a Space.
- Your mic, camera and speaker choices reset once with this update, so pick them again in Settings.
- A call now survives the signaling server going down, instead of ending after about a minute and a half.
- Sharing a window whose sound cannot be captured now shares it without sound and says so, instead of echoing the whole call back to the room.
- Whispers raise one notification per conversation, and shared-folder download notifications are off by default.
- The About window gained a Privacy tab, and Help gained troubleshooting, including a guide to hosting on your PC.
- Fixed a camera switch losing the stage, a second launch breaking transfers in progress, and push-to-talk silently working only while Chickadee is focused; a .env file for self-hosting is now read only from the app's own folder.

## 0.9.1 - 2026-11-10

- Calls, file transfers, soundboard clips, chat images and shared-folder downloads now connect through handshakes encrypted with the Space's invite code, so a signaling server can no longer listen in on a call.
- Everyone needs this version to call each other, and a Space on a self-hosted signaling server needs that server updated first.
- A Space made before invite codes carried a key has no calls or file transfers until its owner opens Chickadee once and shares the new invite code.
- A crash in one panel or window no longer ends the call, a crashed window reloads itself, and every crash screen offers Report a problem.
- A damaged settings file or sound library is restored from a backup instead of being silently reset, which used to lose your Spaces.
- The person menu folds Mute, File sharing and Kick or Ban into submenus, and clicking your own avatar in the sidebar room list mutes your mic.
- Speak for me and read-aloud gained a Custom voice mode, blended from two stock voices.
- Kicking someone from a Space now asks for confirmation, and a kicked or banned member keeps their saved chat of that Space.
- Fixed a failed update download getting stuck, a closed window's share falling back to your whole screen, and a hung server delaying the switch to the backup.
- Dialogs keep keyboard focus inside them, and an unknown invite code now explains that no member may have been online lately.

## 0.9.0 - 2026-11-07

- Chat can be read aloud with Windows voices, for every message or only your mentions, with your choice of voice and speed, per-person mute and your own pronunciation fixes, all in a new Text-to-speech settings tab.
- Speak for me turns what you type in a room into speech everyone hears in the call, using an optional voice pack download with four voices of its own.
- Echo cancellation now also removes game and system audio coming out of your speakers, not just the people in the call.
- A hardware-encoded game screen share keeps its framerate instead of dropping to a few frames per second.
- The app uses less CPU and memory: smaller thumbnails, no video sent to you while minimized, no camera service in voice-only calls, a keyboard-only hotkey hook, and a smaller install without ffmpeg.
- Two new sound sets, Arcade and Kalimba, plus new sounds for watching a stream, cameras turning on and off, and incoming files.
- Save or decline an incoming file straight from its Windows notification, and set one icon and color for a whole soundboard group.
- Fixed changing echo cancellation, noise suppression or auto gain mid-call doing nothing until you rejoined.
- Fixed many smaller bugs across calls, chat, settings, keybinds, file transfers and moderation, including mic and camera picks being lost while the device was opening.
- Everyone should update: older versions can show people in the wrong rooms.

## 0.8.1 - 2026-10-31

- This version changes how profiles and Spaces travel between apps, so everyone should update together.
- The server can no longer read names, avatars, statuses, reactions, dice rolls, soundboard clip names, Space and room names or file names: all of it is now encrypted with the Space's invite code, and the server only sees who whispers whom.
- Space owners can move a Space to a new one with a new invite code from the Moderation settings, and everyone online follows along.
- Calls now only connect between people who hold the Space's invite code, tiles show who still needs it, a call that cannot connect says so, and a new Network check in Connection settings tests for strict networks.
- Joining an empty Space by invite code now works, and new users get a short how-it-works step during setup, which Help now explains too.
- Chat marks where new messages start since you last looked, and where earlier messages were missed while you were away (50 message in-memory server buffer).
- Drag Space tiles to reorder them, export a single soundboard clip, and Move to another PC now carries your identity and Space ownership in one file.
- Fixed noise suppression silently turning off after updating to 0.8.0, and the removed Max voice quality now falls back to High instead of being uncapped.
- You can export individual soundboard clips now (as well as clip groups and all of your soundboard clips).

## 0.8.0 - 2026-10-28

- The app now connects to a new always-on signaling server first, keeping the old one as a backup which it will automatically switch to in case of downtime.
- Edit or delete your own chat messages and whispers for everyone, and /roll dice that the server rolls so nobody can fake a result.
- Report a problem from the logo menu or About, with an optional log and crash report you can review before sending.
- A signaling server can now tell the app it needs updating, and a refused connection shows why in the lounge, the room list and chat instead of retrying forever.
- Screen sharing on the stage uses hardware H.264 where your GPU supports it, and a new Strong noise suppression option cleans up the mic at the cost of some CPU.
- New options: hide your own tile or people without video, choose whether your camera preview is mirrored, a Do Not Disturb key, and a hardware acceleration switch.
- Updated the default themes of Chickadee Chat.
- Stop watching a stream is easier to find, including while the stage is still connecting.
- Fixed calls that could fail to recover after a connection drop, and editing a Space's backup servers no longer drops everyone's call.

## 0.7.1 - 2026-10-24

- This version changes how chat and status travel between apps, so everyone should update together.
- Added Space chat beside room chat, with recent messages replayed when you join, and text Whispers to one or a few people, all encrypted end to end with a key carried in the invite code.
- Chat gained slash commands (/me, /w, /r, /sb, /react, /roll, /away, /dnd, /status and more), :shortcode: emoji from one bundled set everyone sees the same, and drafts kept per channel.
- Added an Invisible status that shows you as offline to everyone outside your room, and Idle is now called Away.
- The window has a new layout: chat and the soundboard are side panels you can drag into tabs or side by side, one control bar runs along the bottom, and new settings add a mini sidebar, a sidebar on the right and the control bar on top.
- Settings is redesigned as cards, with new options for whispers, mention sounds, Space chat during a call, the taskbar badge and 12 or 24 hour time.
- New sound effects, a refreshed light theme called Day, 135 room icons, and a soundboard bar with its own mute, volume and a Stop that silences clips for the whole room.
- Space owners can reorder rooms by dragging, set a room's user limit and features when creating it, and delete a Space by typing DELETE, and Disconnect now leaves a Space without removing it from your list.
- Soundboard clips can be exported to folders, a group can be deleted together with its sounds, and a shared folder can be previewed before you share it.
- Fixed screen share breaking, a person who joined during a screen share losing their voice, output volume not applying to every sound, and clicking a notification not bringing the app forward.

## 0.7.0 - 2026-09-28

- Sending files and chat images now needs this version on both ends, so update together.
- The camera and screen-share button turns red while you broadcast, and Leave asks you to confirm while you are on camera or sharing your screen.
- When someone takes over the stage, your screen share stops and a message says who took it.
- About, Help and Legal are now tabs of one window, opened from the title bar logo.
- Settings search now finds every setting, including Reset Settings, voice hold time and Do Not Disturb, and Reset Settings asks you to confirm first.
- Soundboard groups remember which of their sounds were on, so switching a group off and back on, or swapping banks, brings back exactly those sounds.
- Renaming yourself no longer briefly drops you from the call, and a Space you are kicked or banned from now leaves your list with a message saying so.
- Fixed the camera doing nothing without a microphone, a microphone picked from the control bar not switching, and Do Not Disturb not silencing read-aloud.
- Fixed a Space's rooms, banner and accent color reverting after a restart, and banner or accent changes made while offline never reaching the Space.
- File transfers check for free disk space before they start, and one whose sender stops responding now ends after 45 seconds instead of hanging.

## 0.6.9 - 2026-09-17

- Added peer-to-peer Shared Folders: share a local folder with members of a Space (everyone or trusted viewers) so they can browse and download files directly.
- Added a dedicated File Sharing settings tab with controls for who can send you files, upload and download speed limits, and a configurable download folder.
- Multi-file transfers now stream sequentially over a single connection instead of opening separate connections for each file.
- Audio clips can now be trimmed directly inside the sound manager, complete with waveform peaks and live preview.
- Rapidly triggering soundboard clips incurs an escalating cooldown to prevent audio flooding.
- Hovering over a room in the sidebar displays current and maximum user limits.
- Added an optional spell check toggle for the chat panel under Settings > Chat (default off).
- Dropdowns automatically open upward when there is not enough room below the trigger.
- Reset Layout in Settings now also resets sidebar and side panel widths.
- Double-clicking any custom color swatch in the color picker allows editing it directly.

## 0.6.8 - 2026-09-11

- MIDI controllers now work with every keybind, not just the soundboard: push-to-talk, mute, deafen, camera, screen share, chat, TTS, leave room and compact mode can each learn a pad or a pedal, from any Settings tab that shows that keybind.
- Push-to-talk, mute and deafen respond to a MIDI pad being held or toggled, so a foot pedal works the same way a held key does.
- Added configurable global hotkeys to leave your current room and toggle compact window mode.
- The space switcher now shows widescreen banner tiles with right-click context menus to configure, leave or manage Spaces.
- Creating and joining Spaces is now unified into a single streamlined dialog, and Spaces can be deleted from Space Settings.
- Added audio cues and customizable sound effect slots for joining and leaving a Space.

## 0.6.7 - 2026-09-08

- Soundboard groups can now be collapsed in the sound manager, and their collapsed state is remembered across restarts.
- Soundboard groups can now be assigned hotkeys and MIDI notes to quickly toggle or swap active groups on the fly.
- Soundboard trigger positions now support custom colors for each of the 25 slots.
- MIDI controllers can now learn and clear bindings directly for soundboard slots and the panel toggle.
- Space Settings now uses a tabbed window layout with automatic saving, matching the main Settings window.
- Fixed update notifications and file transfer cards clipping off-screen when the window is in compact mode.

## 0.6.6 - 2026-09-07

- MIDI controllers now work with the soundboard: pads were never detected before, because the app was denying itself the MIDI access it asked for.
- The soundboard's trigger settings (firing clips while another app is focused, and MIDI input) now appear in the Soundboard tab too, instead of only under Keybindings.

## 0.6.5 - 2026-09-07

- Chat messages can carry images now: paste, drop or attach one, and click it to open a full-size view you can copy or save from. The picture travels straight to the people in the room rather than through the server, and Settings has a Chat tab choice of downloading images automatically, only when you click them, or never.
- Typing @ in chat suggests people in the room, highlights messages that mention you, plays its own sound and can notify you while the window is in the background.
- Soundboard categories are now called groups, and each one can be switched on or off straight from the panel: your trigger keys and MIDI pads re-point at whatever is active. Turning on a group that does not fit switches off whatever it needs to, last group first, so swapping a full board is still one click.
- Sounds shared by other people arrive far faster and no longer stop syncing partway through a long session.
- A sound that has not arrived yet now says whether it is still downloading or is not coming, with a per-person progress count.
- A sound triggered a moment before it finished arriving now plays once it lands instead of staying silent.
- Rapid-firing soundboard clips now costs a growing cooldown, so nobody can flood a room with noise.
- The update prompt now lists what changed in the release, and the full changelog is in the About window.

## 0.6.3 - 2026-09-05

- Settings is now a searchable, tabbed window: search any setting by name and jump straight to it.
- Added a My Profile tab gathering display name, avatar, accent color and custom status in one place.
- Settings can be exported to a JSON backup and imported again from the App tab.
- Microphone sensitivity now uses one consistent level meter everywhere it appears.

## 0.6.2 - 2026-09-04

- Soundboard icon picker gained search, so a glyph can be found by what it means rather than by scrolling.

## 0.6.1 - 2026-09-04

- Added the Soundboard side panel: trigger your own clips or the bundled presets, with per-clip sharing.
- Chat panel gained search, replies and a right-click menu.
- Video quality and upload limit became a single preset choice instead of two settings that could disagree.
- Audio and video quality settings now actually change what is sent: previously some only affected what was received.
- Space owners can set a space-wide UI accent color.
- The window remembers its size and position per monitor arrangement.
- The compact dock gained a live strip showing what you are sending and who holds the stage.
- Fixed renaming a Space discarding its owner, banner and accent color.
