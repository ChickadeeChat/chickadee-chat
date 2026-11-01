import { useState } from 'react';
import { ArrowLeftRight, ChevronRight, KeyRound, Lock, Monitor, type LucideIcon } from 'lucide-react';
import { CHAT_REPLAY_MAX } from '@chickadee/shared';
import { ROWS, TAB_LABELS } from './settings/settingsRows';

export const HOW_IT_WORKS: { icon: LucideIcon; title: string; line: string; detail: string }[] = [
  {
    icon: ArrowLeftRight,
    title: 'Calls go direct',
    line: 'Voice, video and files go straight to your friends.',
    detail: 'A small server only introduces you, then steps aside. Nothing sits in the middle of your call.',
  },
  {
    icon: Lock,
    title: 'Chat stays sealed (E2EE)',
    line: 'Only people in your Space can read it.',
    detail: `Messages, names and avatars are encrypted before they leave your PC. The server holds the last ${CHAT_REPLAY_MAX} lines, still sealed and only in memory, so you can catch up when you join.`,
  },
  {
    icon: KeyRound,
    title: 'The invite code is the key',
    line: 'Anyone with it can join, so share it only with friends.',
    detail: 'It carries your Space’s encryption key. Lost it? Any member can copy it again from the Space banner.',
  },
  {
    icon: Monitor,
    title: 'No account',
    line: 'You live on this PC.',
    detail: `No email or password. Switching PCs? Settings → ${TAB_LABELS[ROWS.moveIdentity.tab]} → ${ROWS.moveIdentity.label}.`,
  },
];

export function HowItWorksCards(): React.JSX.Element {
  const [open, setOpen] = useState<readonly boolean[]>([]);
  return (
    <div className="how-cards">
      {HOW_IT_WORKS.map(({ icon: Icon, title, line, detail }, i) => (
        <button
          key={title}
          type="button"
          className={`how-card${open[i] ? ' how-card--open' : ''}`}
          aria-expanded={!!open[i]}
          onClick={() => setOpen((o) => HOW_IT_WORKS.map((_, j) => (j === i ? !o[j] : !!o[j])))}
        >
          <span className="how-card__icon">
            <Icon size={18} />
          </span>
          <span className="how-card__body">
            <span className="how-card__title">{title}</span>
            <span className="how-card__line">{line}</span>
            {open[i] && <span className="how-card__detail">{detail}</span>}
          </span>
          <ChevronRight size={14} className="how-card__chevron" />
        </button>
      ))}
    </div>
  );
}
