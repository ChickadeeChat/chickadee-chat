interface MentionAutocompleteProps {
  candidates: string[];
  activeIndex: number;
  onPick: (name: string) => void;
  onHover: (index: number) => void;
}

/**
 * Member picker shown while typing an `@`. Positioned by CSS relative to the
 * composer (not `ChevronMenu`): it's anchored to a fixed edge of a panel that's
 * already on screen, so the anchor-rect measuring and portalling that popover
 * does would buy nothing here.
 */
export function MentionAutocomplete({
  candidates,
  activeIndex,
  onPick,
  onHover,
}: MentionAutocompleteProps): React.JSX.Element {
  return (
    <div className="mention-menu menu-surface" role="listbox">
      {candidates.map((name, i) => (
        <button
          key={name}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          className={`menu-item${i === activeIndex ? ' menu-item--active' : ''}`}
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
    </div>
  );
}
