import { leadingEmoji } from './customStatus';
import { EMOJI_NAMES } from './emojiNames';

export interface Emoji {
  char: string;
  codes: string[];
  keywords: string[];
}

export interface EmojiGroup {
  id: string;
  name: string;
  icon: string;
  emojis: string[];
}

// Complete, curated database of emojis organized into 6 standard groups
export const GROUPS: EmojiGroup[] = [
  {
    id: 'smileys',
    name: 'Smileys & Emotion',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇',
      '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '😋', '😛', '😜',
      '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐',
      '😑', '😶', '😏', '😒', '🙄', '😬', '🤥', '😌', '😔', '😪',
      '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶',
      '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓', '🧐', '😕', '😟',
      '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺', '😦', '😧', '😨',
      '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩',
      '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '☠️',
      '💩', '🤡', '👹', '👺', '👻', '👽', '👾', '🤖',
    ],
  },
  {
    id: 'gestures',
    name: 'Gestures & People',
    icon: '👍',
    emojis: [
      '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞',
      '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '👍',
      '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '👐', '🤲', '🤝',
      '🙏', '✍️', '💅', '🤳', '💪', '🦵', '🦶', '👂', '👃', '🧠',
      '🫀', '🫁', '🦷', '🦴', '👀', '👁️', '👅', '👄',
    ],
  },
  {
    id: 'nature',
    name: 'Animals & Nature',
    icon: '🐶',
    emojis: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
      '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦆', '🦅',
      '🦉', '🦇', '🐺', '🐗', '🐴', '🦄', '🐝', '🐛', '🦋', '🐌',
      '🐞', '🐜', '🦟', '🦗', '🕷️', '🦂', '🐢', '🐍', '🦎', '🐙',
      '🦑', '🦐', '🦞', '🦀', '🐡', '🐠', '🐟', '🐬', '🐳', '🦈',
      '🐊', '🐅', '🐆', '🦓', '🦍', '🐘', '🦛', '🦏', '🐪', '🦒',
      '🦘', '🐕', '🐈', '🌲', '🌳', '🌴', '🌵', '🌾', '🌿', '☘️',
      '🍀', '🍁', '🍂', '🍃', '🍄', '🌸', '🌺', '🌹', '🌻', '🌼',
      '🌷', '🌱', '🪴', '🌞', '🌝', '🌛', '🌜', '🌚', '🌕', '🌙',
      '🌎', '🌍', '🌏', '🪐', '💫', '⭐', '🌟', '✨', '⚡', '☄️',
      '💥', '🔥', '🌪️', '🌈', '☀️', '🌤️', '⛅', '☁️', '🌧️', '🌨️',
      '🌩️', '❄️', '☃️', '💨', '💧', '💦', '🫧', '🌊',
    ],
  },
  {
    id: 'food',
    name: 'Food & Drink',
    icon: '🍔',
    emojis: [
      '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐',
      '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑',
      '🥦', '🌶️', '🌽', '🥕', '🧄', '🧅', '🥔', '🍠', '🥐', '🍞',
      '🥖', '🥨', '🧀', '🥚', '🍳', '🥞', '🧇', '🥓', '🥩', '🍗',
      '🍖', '🌭', '🍔', '🍟', '🍕', '🥪', '🥙', '🌮', '🌯', '🥗',
      '🥘', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🥟', '🍤', '🍙',
      '🍚', '🍘', '🍦', '🍧', '🍨', '🍩', '🍪', '🎂', '🍰', '🧁',
      '🥧', '🍫', '🍬', '🍭', '🍮', '🍯', '🍿', '🥜', '🌰', '🥛',
      '🍼', '☕', '🫖', '🍵', '🍶', '🍾', '🍷', '🍸', '🍹', '🍺',
      '🍻', '🥂', '🥃', '🥤', '🧋', '🧃', '🧉', '🧊',
    ],
  },
  {
    id: 'objects',
    name: 'Activities & Objects',
    icon: '🎮',
    emojis: [
      '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🎱', '🏓',
      '🏸', '🏒', '🥊', '🥋', '🛹', '🛼', '🎿', '🏂', '🏋️', '🎯',
      '🎮', '🕹️', '🎲', '🧩', '🎨', '📱', '💻', '🖥️', '🖨️', '⌨️',
      '🖱️', '📷', '📸', '📹', '🎥', '📽️', '📺', '📻', '🎙️', '🎧',
      '🎤', '🎬', '🎫', '🏆', '🥇', '🥈', '🥉', '🏅', '💡', '🔦',
      '🏮', '📔', '📕', '📖', '📗', '📘', '📙', '📚', '📓', '💰',
      '🪙', '💵', '💸', '💳', '✉️', '📧', '📦', '✏️', '✒️', '📝',
      '📁', '📂', '📅', '📆', '📊', '📌', '📍', '📎', '✂️', '🔒',
      '🔓', '🔑', '🗝️', '🔨', '🪓', '⛏️', '🛠️', '🗡️', '⚔️', '💣',
      '🛡️', '🔧', '🔩', '⚙️', '⚖️', '🔗', '🧰', '🧲', '🧪', '🔬',
      '🔭', '💉', '💊', '🩹', '🚪', '🪞', '🛏️', '🛋️', '🪑', '🚿',
      '🛁', '🧹', '🧺', '🧻', '🧼', '🧽', '🛒', '🚬', '⚰️', '🗿',
      '🎉', '🎊', '🎈',
    ],
  },
  {
    id: 'symbols',
    name: 'Symbols',
    icon: '💡',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔',
      '❤️‍🔥', '❤️‍🩹', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟',
      '☮️', '✝️', '☯️', '☸️', '🕉️', '✡️', '🔯', '🕎', '☦️', '🛐',
      '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐',
      '♑', '♒', '♓', '🆔', '⚛️', '⚠️', '⛔', '🚫', '⬆️', '↗️',
      '➡️', '↘️', '⬇️', '↙️', '⬅️', '↖️', '↕️', '↔️', '↩️', '↪️',
      '⤴️', '⤵️', '🔃', '🔄', '🔙', '🔚', '🔛', '🔜', '🔝', '🔀',
      '🔁', '🔂', '▶️', '⏩', '⏭️', '⏯️', '◀️', '⏪', '⏮️', '🔼',
      '⏫', '🔽', '⏬', '⏸️', '⏹️', '⏺️', '🔅', '🔆', '📶', '📳',
      '📴', '♀️', '♂️', '✖️', '➕', '➖', '➗', '♾️', '‼️', '⁉️',
      '❓', '❔', '❕', '❗', '💲', '♻️', '⭕', '✅', '☑️', '✔️',
      '❌', '❎', '〽️', '✳️', '✴️', '❇️', '©️', '®️', '™️', '🔠',
      '🔡', '🔢', '🔣', '🔤', '🅰️', '🆎', '🅱️', '🆑', '🆒', '🆓',
      'ℹ️', '🆕', '🆖', '🅾️', '🆗', '🅿️', '🆘', '🆙', '🆚', '🔴',
      '🟠', '🟡', '🟢', '🔵', '🟣', '🟤', '⚫', '⚪', '🟥', '🟧',
      '🟨', '🟩', '🟦', '🟪', '🟫', '⬛', '⬜', '🔷', '🔶', '🔹',
      '🔸', '🔺', '🔻', '💠', '🔘', '🔳', '🔲', '💬', '💭', '🗯️',
      '💯', '💢', '🚀',
    ],
  },
];

export const EMOJI_DATABASE: Emoji[] = (() => {
  const seen = new Set<string>();
  const db: Emoji[] = [];

  for (const cat of GROUPS) {
    for (const char of cat.emojis) {
      if (!seen.has(char)) {
        seen.add(char);
        const [codes, keywords] = EMOJI_NAMES[char] ?? ['', ''];
        db.push({
          char,
          codes: codes.split(' ').filter(Boolean),
          keywords: keywords.split(' ').filter(Boolean),
        });
      }
    }
  }

  return db;
})();

const BY_CODE = new Map<string, string>();
for (const e of EMOJI_DATABASE) for (const c of e.codes) if (!BY_CODE.has(c)) BY_CODE.set(c, e.char);

export function emojiForCode(code: string): string | undefined {
  return BY_CODE.get(code);
}

export function searchEmojis(query: string): string[] {
  const q = query.toLowerCase().trim().replace(/^:|:$/g, '');
  if (!q) return [];

  const buckets: string[][] = [[], [], [], [], []];
  for (const e of EMOJI_DATABASE) {
    const words = e.codes.flatMap((c) => c.split('_'));
    let rank = -1;
    if (e.char.includes(q) || e.codes.includes(q)) rank = 0;
    else if (e.codes.some((c) => c.startsWith(q))) rank = 1;
    else if (e.keywords.includes(q) || words.includes(q)) rank = 2;
    else if (e.keywords.some((k) => k.startsWith(q)) || words.some((w) => w.startsWith(q))) rank = 3;
    else if (e.keywords.some((k) => k.includes(q)) || e.codes.some((c) => c.includes(q))) rank = 4;
    if (rank >= 0) buckets[rank]!.push(e.char);
  }
  const typed = leadingEmoji(query.trim())?.emoji;
  return [...new Set([...(typed ? [typed] : []), ...buckets.flat()])].slice(0, 100);
}

export function getRandomEmoji(exclude?: string): string {
  const pool = exclude ? EMOJI_DATABASE.filter((e) => e.char !== exclude) : EMOJI_DATABASE;
  const list = pool.length > 0 ? pool : EMOJI_DATABASE;
  return list[Math.floor(Math.random() * list.length)]?.char ?? '😊';
}
