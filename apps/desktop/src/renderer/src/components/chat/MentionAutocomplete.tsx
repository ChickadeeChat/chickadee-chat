import { AtSign, Mouth } from 'lucide-react';
import { ChatStrip } from './ChatStrip';

interface MentionAutocompleteProps {
  candidates: string[];
  activeIndex: number;
  onPick: (name: string) => void;
  onHover: (index: number) => void;
  /** Picking for `/w` rather than an `@`: only the strip's icon and label differ. */
  whisper?: boolean;
  /** A name's person accent, if anyone present has it. */
  colorOf?: (name: string) => string | undefined;
}

/**
 * Member picker shown while typing an `@` or `/w`, docked on the input bar like
 * the reply and To rows. Names keep their full width and scroll sideways instead.
 */
export function MentionAutocomplete({
  candidates,
  activeIndex,
  onPick,
  onHover,
  whisper,
  colorOf,
}: MentionAutocompleteProps): React.JSX.Element {
  return (
    <ChatStrip
      className="mention-menu"
      icon={whisper ? <Mouth aria-hidden="true" /> : <AtSign aria-hidden="true" />}
      label={whisper ? 'Whisper to' : 'Mention'}
      scroll
      role="listbox"
      contentKey={candidates.join('\n')}
    >
      {candidates.map((name, i) => (
        <button
          key={name}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          className={`mention-menu__name${i === activeIndex ? ' mention-menu__name--active' : ''}`}
          style={{ '--who': colorOf?.(name) } as React.CSSProperties}
          // The composer keeps focus: a blur here would close the picker before
          // the click could land.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(name);
          }}
          onMouseEnter={() => onHover(i)}
        >
          {name}
        </button>
      ))}
    </ChatStrip>
  );
}
