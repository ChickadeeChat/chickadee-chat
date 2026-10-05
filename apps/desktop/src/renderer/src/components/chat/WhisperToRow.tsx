import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Mouth, X } from 'lucide-react';
import { MAX_WHISPER_RECIPIENTS } from '@chickadee/shared';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { ChatStrip } from './ChatStrip';
import { ContextMenu, contextMenuAnchor } from '../ContextMenu';

interface WhisperToProps {
  to: string[];
  candidates: WhisperCandidate[];
  onChange: (to: string[]) => void;
}

/**
 * Who the next message whispers to, shown only while someone is picked. Sticky:
 * the composer never clears it on send, so this row is what says the next line
 * will not reach the table.
 */
export function WhisperToRow({ to, candidates, onChange }: WhisperToProps): React.JSX.Element | null {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (to.length === 0) return null;
  const nameOf = (userId: string): string => candidates.find((c) => c.userId === userId)?.name ?? 'Someone';
  // Each name truncates down to its first letter before the track starts to scroll.
  return (
    <ChatStrip
      className="whisper-to"
      icon={<Mouth aria-hidden="true" />}
      label="Whispering to"
      scroll
      contentKey={to.join()}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu(contextMenuAnchor(e));
      }}
    >
      {to.map((id) => (
        <span
          key={id}
          className="whisper-to__name"
          style={{ '--who': candidates.find((c) => c.userId === id)?.color } as React.CSSProperties}
        >
          <span className="whisper-to__text" data-fit>
            {nameOf(id)}
          </span>
          <button
            type="button"
            className="whisper-pill__x"
            aria-label={`Remove ${nameOf(id)}`}
            onClick={() => onChange(to.filter((t) => t !== id))}
          >
            <X size={10} />
          </button>
        </span>
      ))}
      {/* Portaled: the chat panel is a size container, which would anchor this fixed menu to its corner. */}
      {menu &&
        createPortal(
          <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} compact>
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                onChange([]);
                setMenu(null);
              }}
            >
              <X size={14} />
              Clear
            </button>
          </ContextMenu>,
          document.body,
        )}
    </ChatStrip>
  );
}

/** The people a whisper can go to, as checkable menu rows; picking keeps the menu open. */
export function WhisperPeople({ to, candidates, onChange }: WhisperToProps): React.JSX.Element {
  const full = to.length >= MAX_WHISPER_RECIPIENTS;
  const here = candidates.filter((c) => c.inRoom);
  const section = (label: string, list: WhisperCandidate[]): React.ReactNode =>
    list.length > 0 && (
      <>
        <div className="plus-menu__label">{label}</div>
        {list.map((c) => {
          const selected = to.includes(c.userId);
          const capped = !selected && full;
          return (
            <button
              key={c.userId}
              type="button"
              role="menuitemcheckbox"
              aria-checked={selected}
              className="menu-item"
              disabled={!c.reachable || capped}
              title={!c.reachable ? c.unreachableReason : capped ? `Up to ${MAX_WHISPER_RECIPIENTS} people` : undefined}
              onClick={() => onChange(selected ? to.filter((id) => id !== c.userId) : [...to, c.userId])}
            >
              <span className="whisper-check">{selected && <Check size={11} />}</span>
              {c.name}
            </button>
          );
        })}
      </>
    );
  return (
    <>
      {/* On top: the flyout grows upward from its bottom edge, so a row added here leaves the people where they are. */}
      {to.length > 0 && (
        <button type="button" className="menu-item" onClick={() => onChange([])}>
          Everyone (no whisper)
        </button>
      )}
      {section('In this room', here)}
      {section(here.length > 0 ? 'Elsewhere in the Space' : 'In the Space', candidates.filter((c) => !c.inRoom))}
    </>
  );
}
