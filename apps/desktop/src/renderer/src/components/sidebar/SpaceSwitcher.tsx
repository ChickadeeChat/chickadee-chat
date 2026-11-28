import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SpaceManagePanel } from './SpaceManagePanel';
import { useSetting } from '../../hooks/useSetting';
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
      // composedPath, not contains: the invite menu's backdrop unmounts in its own click before this runs.
      if (containerRef.current && !e.composedPath().includes(containerRef.current)) {
        setMenuOpen(false);
      }
    }

    document.addEventListener('click', handleOutsideClick);
    return () => {
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [menuOpen]);

  // The rail has no room for the menu, and a modal opened from it (Create, Join, a tile's Space Settings) replaces it.
  const modal = useOpenModal();
  useEffect(() => {
    if (mini || modal) setMenuOpen(false);
  }, [mini, modal]);

  const copyActive = (withPage?: boolean): Promise<boolean> => (activeSpace ? copyInviteCode(activeSpace, store.getUserId(), withPage) : Promise.resolve(false));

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
          if (mini) onExpand();
          setMenuOpen(true);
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
                {activeSpace?.name}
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
        onCopyCode={copyActive}
      />
    </div>
  );
}
