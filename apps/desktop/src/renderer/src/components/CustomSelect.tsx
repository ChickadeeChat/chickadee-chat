import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useOverlay } from '../lib/overlays';

interface SelectOption {
  value: string;
  label: string;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;

export interface SelectMenuPlacement {
  top?: number;
  bottom?: number;
  /** Px the menu may grow on that side; past it, it scrolls. */
  room: number;
}

/**
 * Below the trigger when the menu fits there, otherwise on whichever side has
 * more room: a select near the bottom of the window opens upward rather than
 * past its edge, where the window clips it.
 */
export function placeSelectMenu(
  trigger: { top: number; bottom: number },
  menuHeight: number,
  viewportHeight: number,
): SelectMenuPlacement {
  const below = Math.max(0, viewportHeight - VIEWPORT_MARGIN - trigger.bottom - MENU_GAP);
  const above = Math.max(0, trigger.top - MENU_GAP - VIEWPORT_MARGIN);
  if (menuHeight <= below || below >= above) return { top: trigger.bottom + MENU_GAP, room: below };
  return { bottom: viewportHeight - trigger.top + MENU_GAP, room: above };
}

export function CustomSelect({
  value,
  onChange,
  options,
  className,
}: CustomSelectProps): React.JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [placement, setPlacement] = useState<SelectMenuPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useOverlay({ onClose: () => setAnchor(null), active: anchor !== null });

  const selectedLabel = options.find((o) => o.value === value)?.label ?? options[0]?.label ?? '';

  // The menu's height is only known once it renders; a layout effect places it
  // before the first paint, so it never shows on the wrong side first.
  useLayoutEffect(() => {
    if (anchor && menuRef.current) {
      setPlacement(placeSelectMenu(anchor, menuRef.current.offsetHeight, window.innerHeight));
    }
  }, [anchor]);

  function handleOpen(): void {
    setPlacement(null);
    setAnchor(triggerRef.current?.getBoundingClientRect() ?? null);
  }

  function handleSelect(val: string): void {
    onChange(val);
    setAnchor(null);
  }

  return (
    <div className={`custom-select${className ? ` ${className}` : ''}`}>
      <button
        ref={triggerRef}
        className="custom-select__trigger"
        onClick={handleOpen}
        type="button"
      >
        <span className="custom-select__trigger-label">{selectedLabel}</span>
        <ChevronDown size={11} />
      </button>

      {anchor && (
        <>
          <div className="backdrop backdrop--dropdown" onClick={() => setAnchor(null)} />
          <div
            ref={menuRef}
            className="custom-select__menu menu-surface edge-fade"
            style={
              {
                left: anchor.left,
                width: anchor.width,
                top: placement ? placement.top : anchor.bottom + MENU_GAP,
                bottom: placement?.bottom,
                ...(placement ? { '--menu-room': `${placement.room}px` } : {}),
              } as React.CSSProperties
            }
          >
            <ul className="custom-select__list edge-fade__scroll">
              {options.map((opt) => (
                <li key={opt.value}>
                  <button
                    type="button"
                    className={`menu-item${opt.value === value ? ' menu-item--active' : ''}`}
                    onClick={() => handleSelect(opt.value)}
                  >
                    {opt.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
