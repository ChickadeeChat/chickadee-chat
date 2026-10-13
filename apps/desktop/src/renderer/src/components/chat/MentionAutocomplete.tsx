import { AtSign, Mouth, Slash } from 'lucide-react';
import { CHAT_COMMANDS } from '../../lib/chatCommands';
import { ChatStrip } from './ChatStrip';

interface MentionAutocompleteProps {
  candidates: string[];
  activeIndex: number;
  onPick: (name: string) => void;
  onHover: (index: number) => void;
  /** `/w` and `/` pickers differ from an `@` only in the strip's icon, label and option content. */
  kind: 'mention' | 'whisper' | 'command';
  /** A name's person accent, if anyone present has it. */
  colorOf?: (name: string) => string | undefined;
}

/**
 * Member picker shown while typing an `@` or `/w`, or the command picker for a
 * leading `/`, docked on the input bar like the reply and To rows. Names keep
 * their full width and scroll sideways instead.
 */
export function MentionAutocomplete({
  candidates,
  activeIndex,
  onPick,
  onHover,
  kind,
  colorOf,
}: MentionAutocompleteProps): React.JSX.Element {
  const command = kind === 'command';
  return (
    <ChatStrip
      className="mention-menu"
      icon={command ? <Slash aria-hidden="true" /> : kind === 'whisper' ? <Mouth aria-hidden="true" /> : <AtSign aria-hidden="true" />}
      label={command ? 'Commands' : kind === 'whisper' ? 'Whisper to' : 'Mention'}
      scroll
      role="listbox"
      contentKey={candidates.join('\n')}
    >
      {candidates.map((name, i) => {
        const info = command ? CHAT_COMMANDS.find((c) => c.name === name) : undefined;
        return (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={i === activeIndex}
            className={`mention-menu__name${i === activeIndex ? ' mention-menu__name--active' : ''}`}
            style={command ? undefined : ({ '--who': colorOf?.(name) } as React.CSSProperties)}
            // The composer keeps focus: a blur here would close the picker before
            // the click could land.
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(name);
            }}
            onMouseEnter={() => onHover(i)}
          >
            {command ? `/${name}` : name}
            {info?.args && <span className="mention-menu__args"> {info.args}</span>}
            {info && <span className="mention-menu__hint">{info.hint}</span>}
          </button>
        );
      })}
    </ChatStrip>
  );
}
