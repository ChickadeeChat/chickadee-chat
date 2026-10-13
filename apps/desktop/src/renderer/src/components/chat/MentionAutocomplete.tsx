import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CHAT_COMMANDS } from '../../lib/chatCommands';
import { fitChips } from '../../lib/chipFit';

interface MentionAutocompleteProps {
  candidates: string[];
  activeIndex: number;
  onPick: (name: string) => void;
  onHover: (index: number) => void;
  /** `/w` and `/` pickers differ from an `@` only in the label and the chip content. */
  kind: 'mention' | 'whisper' | 'command';
  /** A name's person accent, if anyone present has it. */
  colorOf?: (name: string) => string | undefined;
  /** How many leading candidates are on screen, reported whenever the cut settles. */
  onFit: (count: number) => void;
}

/**
 * Member picker shown while typing an `@` or `/w`, or the command picker for a
 * leading `/`, docked on the input bar like the reply and To rows. Names wrap
 * as pills onto at most three lines; what does not fit gives way to "+N".
 */
export function MentionAutocomplete({
  candidates,
  activeIndex,
  onPick,
  onHover,
  kind,
  colorOf,
  onFit,
}: MentionAutocompleteProps): React.JSX.Element {
  const command = kind === 'command';
  const rowRef = useRef<HTMLDivElement>(null);
  const contentKey = candidates.join('\n');
  // null (or another key's cut) renders every chip plus the probe, to be measured before paint.
  const [fit, setFit] = useState<{ key: string; shown: number } | null>(null);
  const measuredWidth = useRef(-1);
  const settled = fit?.key === contentKey;
  const shown = settled ? fit.shown : candidates.length;

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || settled) return;
    const kids = Array.from(row.children) as HTMLElement[];
    const probe = kids.pop()!;
    measuredWidth.current = row.clientWidth;
    const count = fitChips(
      kids.map((k) => k.offsetWidth),
      row.clientWidth,
      parseFloat(getComputedStyle(row).columnGap) || 0,
      probe.offsetWidth,
    );
    setFit({ key: contentKey, shown: count });
    onFit(count);
  }, [settled, contentKey, onFit]);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    // Only a width change re-cuts: the cut itself changes the height.
    const observer = new ResizeObserver(() => {
      if (row.clientWidth !== measuredWidth.current) flushSync(() => setFit(null));
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const info = command ? CHAT_COMMANDS.find((c) => c.name === candidates[activeIndex]) : undefined;
  return (
    <div className="mention-menu" role="listbox" aria-label={command ? 'Commands' : kind === 'whisper' ? 'Whisper to' : 'Mention'}>
      <div ref={rowRef} className="mention-menu__chips">
        {candidates.slice(0, shown).map((name, i) => (
          <button
            key={name}
            type="button"
            role="option"
            aria-selected={i === activeIndex}
            className={`mention-menu__name${command ? ' mention-menu__name--command' : ''}${i === activeIndex ? ' mention-menu__name--active' : ''}`}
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
          </button>
        ))}
        {!settled ? (
          <span className="mention-menu__more mention-menu__probe">+{candidates.length}</span>
        ) : (
          shown < candidates.length && (
            <span className="mention-menu__more" title="Keep typing to narrow">
              +{candidates.length - shown}
            </span>
          )
        )}
      </div>
      {info && (
        <div className="mention-menu__foot">
          <b>
            /{info.name}
            {info.args ? ` ${info.args}` : ''}
          </b>{' '}
          <span>{info.hint}</span>
        </div>
      )}
    </div>
  );
}
