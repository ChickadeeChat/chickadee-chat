import type { LucideIcon } from 'lucide-react';
import { Compass, Crown, FolderUp, Keyboard, MessageSquare, Mic, MonitorUp, Music, PanelLeft } from 'lucide-react';
import { ROWS } from './settings/settingsRows';

const HELP_TOPICS: { title: string; icon: LucideIcon; items: [term: string, text: string][] }[] = [
  {
    title: 'Getting started',
    icon: Compass,
    items: [
      ['Join a Space', 'Click the Space banner, choose Join and paste the invite code a friend sent you. No account needed.'],
      ['Invite friends', 'Click the Space banner and use the copy button, or right-click the banner → Copy Space Code.'],
      ['Make a room', 'Use the + beside Rooms. Every member can make one room; the Space Owner manages them all.'],
      ['Find a setting', 'Open Settings from the cog at the bottom of the sidebar (or Ctrl+,) and type in its search box.'],
    ],
  },
  {
    title: 'Voice',
    icon: Mic,
    items: [
      ['Mute and deafen', 'Use the buttons in the control bar at the bottom of the room.'],
      ['Push-to-talk', 'Click Voice in the control bar to switch, then set a key in Settings → Keybindings. No key is set by default.'],
      ['Hotkeys anywhere', 'Push-to-talk, mute and deafen keys work in-game and while minimized. Pick keys your games don’t use.'],
      ['Someone too loud?', 'Right-click their name or hover their tile to set their volume (0–200%) or mute them just for you.'],
      ['Status', 'Click your avatar at the bottom of the sidebar to go Idle, Do Not Disturb or set a custom status.'],
    ],
  },
  {
    title: 'Video & screen share',
    icon: MonitorUp,
    items: [
      ['Share', 'Use the video button in the control bar. Its ▲ menu switches between Screen and Camera and sets resolution and frame rate.'],
      ['Game audio', 'Sharing a window sends only that app’s sound. Sharing a whole screen sends all system sound, so wear headphones.'],
      ['The stage', 'One stream at a time gets the big view. A screen share takes it; spotlight your camera from your own tile.'],
      ['Watch', 'Video is opt-in: click Watch to start receiving it. F or F11 fills the screen, Escape exits.'],
    ],
  },
  {
    title: 'Chat',
    icon: MessageSquare,
    items: [
      ['Space and room chat', 'Space chat reaches the whole Space, room chat only your room. Toggle the panel from the title bar.'],
      ['Images', 'Paste an image, drop it on the chat, or use the + button by the message box.'],
      ['Replies and mentions', 'Hover a message to reply to it; type @ to mention someone. Ctrl+F searches the chat.'],
      ['Whispers', 'Message one or a few people privately: click or right-click someone in Users, use + → Whisper to, open the Whispers tab, or type /w to pick someone (on the Room tab, someone in your room). /r answers the last whisper. Messages and whispers are end-to-end encrypted, so the server relaying them can’t read them; reactions, names, statuses and who talks to whom are not encrypted.'],
      ['Reactions', 'The React button in the control bar floats an emoji over your tile.'],
      ['Read aloud', 'Have messages spoken in Settings → Chat → Text-to-Speech.'],
    ],
  },
  {
    title: 'Files',
    icon: FolderUp,
    items: [
      ['Send files', 'Drop files onto a name in Users, or use the send button that appears on hover. Up to 32 at once.'],
      ['Trusted senders', 'Right-click someone → Trusted File Sender to accept their files without a prompt.'],
      ['Shared folder', 'Share a folder in Settings → File Sharing; others browse it from the folder button on your name.'],
      ['Speed limits', 'Cap upload and download speed in Settings → File Sharing.'],
    ],
  },
  {
    title: 'Soundboard',
    icon: Music,
    items: [
      ['Open it', 'Click the music note in the title bar while you are in a room.'],
      ['Play a sound', 'Click a tile and everyone in the room hears it.'],
      ['Add your own', 'The gear in the panel opens the Sound catalog, where you add clips.'],
      ['Hotkeys and MIDI', 'Bind keys or MIDI pads in Settings → Soundboard → Trigger positions.'],
      ['Too noisy?', 'Right-click someone → Mute soundboard.'],
    ],
  },
  {
    title: 'Owners & moderators',
    icon: Crown,
    items: [
      ['Space Owner (gold crown)', 'Kicks, bans, locks the Space or its rooms, renames and styles the Space, and can hand ownership on.'],
      ['Room Moderator (silver crown)', 'Whoever has been in the room longest. Can kick from the room, lock it and mute someone’s soundboard there.'],
      ['Lock the Space', 'Space Settings → Moderation. Newcomers can’t join with the code; existing members still can.'],
      ['Lock a room', 'Right-click the room. Nobody new can join until everyone has left.'],
    ],
  },
  {
    title: 'Window & layout',
    icon: PanelLeft,
    items: [
      ['Mini sidebar', 'Drag the sidebar edge narrow, or double-click it.'],
      ['Compact dock', 'The collapse button in the title bar shrinks the app to just the sidebar.'],
      ['Panels', 'Drag the edges of the sidebar, chat and soundboard to resize them. Choose their sides in Settings → User Interface.'],
      ['Backup', 'Export or import all your settings in Settings → App Settings.'],
    ],
  },
];

const SHORTCUTS: [keys: string, label: string][] = [
  ['Ctrl+,', ROWS.shortcutSettings.label],
  ['/', ROWS.shortcutFocusChat.label],
  ['Ctrl+F', ROWS.shortcutChatSearch.label],
  ['Enter', ROWS.shortcutSendMessage.label],
  ['Shift+Enter', ROWS.shortcutNewLine.label],
  ['Tab / Enter', ROWS.shortcutMention.label],
  ['F / F11', ROWS.shortcutFillScreen.label],
  ['Escape', ROWS.shortcutClose.label],
];

export function HelpTab(): React.JSX.Element {
  return (
    <div className="help-grid">
      {HELP_TOPICS.map(({ title, icon: Icon, items }) => (
        <section key={title} className="help-card">
          <h3 className="help-card__title">
            <Icon size={16} />
            {title}
          </h3>
          <dl className="help-card__items">
            {items.map(([term, text]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <section className="help-card help-card--wide">
        <h3 className="help-card__title">
          <Keyboard size={16} />
          Shortcuts
        </h3>
        <dl className="help-card__shortcuts">
          {SHORTCUTS.map(([keys, label]) => (
            <div key={keys}>
              <dt>
                <kbd className="kbd">{keys}</kbd>
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
