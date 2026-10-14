import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Picker, PickerChip } from '../../lib/chatCommands';
import { fitChips } from '../../lib/chipFit';
import { resolveSoundboardIcon } from '../../lib/soundboardIcons';

interface MentionAutocompleteProps {
  picker: Picker;
  activeIndex: number;
  onPick: (chip: PickerChip) => void;
  onHover: (index: number) => void;
  /** How many leading chips are on screen, reported whenever the cut settles. */
  onFit: (count: number) => void;
}

/**
 * The composer's picker (`@` names, `/w`, `/sb`, `/react`, `/status` and the
 * leading-`/` command list), docked on the input bar like the reply and To
 * rows. Chips wrap as pills onto at most three lines; what does not fit gives
 * way to "+N".
 */
export function MentionAutocomplete({ picker, activeIndex, onPick, onHover, onFit }: MentionAutocompleteProps): React.JSX.Element {
  const { chips, people } = picker;
  const rowRef = useRef<HTMLDivElement>(null);
  const contentKey = chips.map((c) => c.key).join('\n');
  // null (or another key's cut) renders every chip plus the probe, to be measured before paint.
  const [fit, setFit] = useState<{ key: string; shown: number } | null>(null);
  const measuredWidth = useRef(-1);
  const settled = fit?.key === contentKey;
  const shown = settled ? fit.shown : chips.length;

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

  const foot = chips[activeIndex]?.foot;
  return (
    <div className="mention-menu" role="listbox" aria-label={picker.label}>
      <div ref={rowRef} className="mention-menu__chips">
        {chips.slice(0, shown).map((chip, i) => {
          const Icon = chip.icon ? resolveSoundboardIcon(chip.icon) : null;
          return (
            <button
              key={chip.key}
              type="button"
              role="option"
              aria-selected={i === activeIndex}
              className={`mention-menu__name${people ? '' : ' mention-menu__name--command'}${chip.resting ? ' mention-menu__name--resting' : ''}${i === activeIndex ? ' mention-menu__name--active' : ''}`}
              style={people ? ({ '--who': chip.color } as React.CSSProperties) : undefined}
              // The composer keeps focus: a blur here would close the picker before
              // the click could land.
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(chip);
              }}
              onMouseEnter={() => onHover(i)}
            >
              {Icon && <Icon size={12} aria-hidden="true" />}
              {chip.label}
            </button>
          );
        })}
        {!settled ? (
          <span className="mention-menu__more mention-menu__probe">+{chips.length}</span>
        ) : (
          shown < chips.length && (
            <span className="mention-menu__more" title="Keep typing to narrow">
              +{chips.length - shown}
            </span>
          )
        )}
      </div>
      {foot && (
        <div className="mention-menu__foot">
          <b>{foot.title}</b>{' '}
          {foot.owner ? (
            <span
              className={foot.owner.color ? 'mention-menu__owner mention-menu__owner--person' : 'mention-menu__owner'}
              style={{ '--who': foot.owner.color } as React.CSSProperties}
            >
              {foot.note}
            </span>
          ) : (
            <span>{foot.note}</span>
          )}
        </div>
      )}
    </div>
  );
}
