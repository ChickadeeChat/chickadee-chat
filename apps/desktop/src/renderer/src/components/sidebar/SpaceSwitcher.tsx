import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { SpaceManagePanel } from './SpaceManagePanel';
import { SpaceContextMenu } from './SpaceContextMenu';
import { useCopiedFlash } from '../../hooks/useCopiedFlash';
import { useSetting } from '../../hooks/useSetting';
import { contextMenuAnchor } from '../ContextMenu';
import { copyInviteCode } from '../../lib/spaceKey';
import { store } from '../../lib/settings';
import { useOverlay } from '../../lib/overlays';
import { useOpenModal } from '../../lib/modals';

interface SpaceSwitcherProps {
  /** The mini rail: the header is a bare square, its name in the tooltip, and opening the menu leaves the rail through `onExpand`. */
  mini: boolean;
  onExpand: () => void;
}

/**
 * The sidebar's space header/banner: the active space's name over its banner
 * image with a hover chevron trigger across the title row that reveals the
 * unified dropdown menu (toolbar actions, space switcher).
 */
export function SpaceSwitcher({
  mini,
  onExpand,
}: SpaceSwitcherProps): React.JSX.Element {
  // Off shows a shorter, text-only header instead of the banner.
  const [hideSpaceBanner] = useSetting('hideSpaceBanner');
  const [spaces] = useSetting('spaces');
  const [activeSpaceId] = useSetting('activeSpaceId');
  const [menuOpen, setMenuOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const { copied, flash } = useCopiedFlash();
  const [hovered, setHovered] = useState(false);
  const [typedCode, setTypedCode] = useState('');
  const activeSpace = spaces.find((s) => s.id === activeSpaceId);
  const otherSpaces = spaces.filter((s) => s.id !== activeSpaceId);
  const banner = !hideSpaceBanner && activeSpace ? activeSpace.bannerDataUrl ?? null : null;
  const [bannerLoaded, setBannerLoaded] = useState(false);

  useEffect(() => {
    setBannerLoaded(false);
  }, [banner]);

  const containerRef = useRef<HTMLDivElement>(null);

  useOverlay({ onClose: () => setMenuOpen(false), active: menuOpen });

  useEffect(() => {
    if (!menuOpen) return;

    function handleOutsideClick(e: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }

    document.addEventListener('click', handleOutsideClick);
    return () => {
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) {
      setHovered(false);
    }
  }, [menuOpen]);

  // The rail has no room for the menu, and a modal opened from it (Create, Join, a tile's Space Settings) replaces it.
  const modal = useOpenModal();
  useEffect(() => {
    if (mini || modal) setMenuOpen(false);
  }, [mini, modal]);

  // Typewriter effect for the Copy Space Code hover.
  useEffect(() => {
    if (!hovered || !activeSpace) {
      setTypedCode('');
      return;
    }

    const fullText = activeSpace.id;
    let index = 1;
    setTypedCode(fullText.substring(0, index));
    const interval = setInterval(() => {
      index++;
      setTypedCode(fullText.substring(0, index));
      if (index >= fullText.length) {
        clearInterval(interval);
      }
    }, 15);
    return () => clearInterval(interval);
  }, [hovered, activeSpace]);

  const copyActive = (): Promise<boolean> => (activeSpace ? flash(copyInviteCode(activeSpace, store.getUserId())) : Promise.resolve(false));

  function toggleMenu(e: React.MouseEvent): void {
    e.stopPropagation();
    if (mini) onExpand();
    setMenuOpen((open) => mini || !open);
  }

  return (
    <div ref={containerRef} className="sidebar__space-header-container">
      <div
        className={`sidebar__space-header${banner ? ' sidebar__space-header--banner' : ' sidebar__space-header--minimal'}${mini ? ' sidebar__space-header--mini' : ''}${menuOpen ? ' sidebar__space-header--open' : ''}`}
        onContextMenu={(e) => {
          if (!activeSpace) return;
          e.preventDefault();
          setMenuOpen(false);
          setCtxMenu(contextMenuAnchor(e));
        }}
      >
        {banner && (
          <img
            key={banner}
            ref={(el) => { if (el?.complete && el.naturalWidth > 0 && !bannerLoaded) setBannerLoaded(true); }}
            src={banner}
            alt=""
            decoding="async"
            className={`sidebar__space-header-banner-img${bannerLoaded ? ' sidebar__space-header-banner-img--loaded' : ''}`}
            onLoad={() => setBannerLoaded(true)}
          />
        )}

        <button
          type="button"
          className="space-header__title-row"
          onClick={toggleMenu}
          title={mini ? activeSpace?.name : menuOpen ? 'Close space menu' : 'Open space menu'}
          aria-label={mini ? activeSpace?.name : undefined}
          aria-expanded={menuOpen}
        >
          {!mini && (
            <>
              <span
                className="space-header__name"
                title={activeSpace?.name}
              >
                {copied ? (
                  <span className="space-header__name--code space-header__name--copied"><Check size={16} className="ok-mark" aria-hidden />copied</span>
                ) : hovered && typedCode ? (
                  <span className="space-header__name--code">{typedCode}</span>
                ) : (
                  activeSpace?.name
                )}
              </span>
              <span className="space-header__chevron-wrap">
                <ChevronDown className="space-header__chevron" size={16} />
              </span>
            </>
          )}
        </button>
      </div>

      <SpaceManagePanel
        open={menuOpen}
        activeSpace={activeSpace}
        otherSpaces={otherSpaces}
        onClose={() => setMenuOpen(false)}
        onHoverCopyCode={setHovered}
        onCopyCode={copyActive}
      />

      {ctxMenu && activeSpace && (
        <SpaceContextMenu
          menu={{ space: activeSpace, x: ctxMenu.x, y: ctxMenu.y }}
          isHeader
          onCopyCode={copyActive}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}
