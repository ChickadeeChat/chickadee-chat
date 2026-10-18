import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, ImagePlus, MessageCircle } from 'lucide-react';
import { ChevronMenu } from '../ChevronMenu';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { WhisperPeople } from './WhisperToRow';

interface ComposerPlusMenuProps {
  anchorRect: DOMRect;
  onClose: () => void;
  onAttach?: () => void;
  whisper?: { to: string[]; candidates: WhisperCandidate[]; onChange: (to: string[]) => void };
}

/** The composer's "+": attach an image, or whisper to people from a flyout that grows upward. */
export function ComposerPlusMenu({ anchorRect, onClose, onAttach, whisper }: ComposerPlusMenuProps): React.JSX.Element {
  const [subOpen, setSubOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const subRef = useRef<HTMLDivElement>(null);
  // Offline and Chat-off members still list, greyed with their reason; only an empty Space has nothing to show.
  const nobody = whisper?.candidates.length === 0;

  // A chat panel docked at the window's right edge leaves no room on that side.
  useLayoutEffect(() => {
    if (subOpen && subRef.current) setFlip(subRef.current.getBoundingClientRect().right > window.innerWidth - 8);
  }, [subOpen]);

  return (
    <ChevronMenu anchorRect={anchorRect} onClose={onClose} className="plus-menu menu-surface">
      {onAttach && (
        <button
          type="button"
          className="menu-item"
          onMouseEnter={() => setSubOpen(false)}
          onClick={() => {
            onAttach();
            onClose();
          }}
        >
          <ImagePlus size={14} />
          Attach image
        </button>
      )}
      {whisper && (
        // The reason sits on the wrapper: a disabled button takes no pointer events.
        <div
          className="plus-menu__whisper"
          title={nobody ? 'Nobody else is in this Space' : undefined}
          onMouseEnter={() => setSubOpen(!nobody)}
        >
          <button
            type="button"
            className={`menu-item${subOpen ? ' menu-item--active' : ''}`}
            disabled={nobody}
            aria-haspopup="menu"
            aria-expanded={subOpen}
            onClick={() => setSubOpen((open) => !open)}
          >
            <MessageCircle size={14} />
            Whisper to
            <ChevronRight size={14} className="plus-menu__chevron" />
          </button>
          {subOpen && (
            <div ref={subRef} role="menu" className={`plus-menu__sub menu-surface edge-fade${flip ? ' plus-menu__sub--flip' : ''}`}>
              <div className="plus-menu__list edge-fade__scroll">
                <WhisperPeople {...whisper} />
              </div>
            </div>
          )}
        </div>
      )}
    </ChevronMenu>
  );
}
