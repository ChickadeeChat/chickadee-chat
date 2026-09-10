import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SpaceManagePanel } from './SpaceManagePanel';
import { sanitizeBannerDataUrl, type SpaceInfo } from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

interface SpaceSwitcherProps {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (id: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  onDeleteSpace: (id: string) => void;
  onSpaceSettings: (id: string) => void;
  /** Hide the space banner image and show a shorter, text-only header instead. */
  hideSpaceBanner: boolean;
  /** Owner-only Lock Space action in the banner's action row (active space only). */
  canLockSpace?: boolean;
  spaceLocked?: boolean;
  onToggleSpaceLock?: (locked: boolean) => void;
  /** Local stable userId — active-space owner check for "Leave" vs "Delete" labels. */
  myUserId: string;
}

/**
 * The sidebar's space header/banner: the active space's name over its banner
 * image with a hover chevron trigger across the title row that reveals the
 * unified dropdown menu (Space Settings, Copy Code, Lock, Delete/Leave, space switcher).
 */
export function SpaceSwitcher({
  spaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onDeleteSpace,
  onSpaceSettings,
  hideSpaceBanner,
  canLockSpace = false,
  spaceLocked = false,
  onToggleSpaceLock,
  myUserId,
}: SpaceSwitcherProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [typedCode, setTypedCode] = useState('');
  const activeSpace = spaces.find((s) => s.id === activeSpaceId);
  const otherSpaces = spaces.filter((s) => s.id !== activeSpaceId);
  const noSpaces = spaces.length === 0;
  const safeBanner = !hideSpaceBanner && activeSpace ? sanitizeBannerDataUrl(activeSpace.bannerDataUrl) : null;
  const [bannerLoaded, setBannerLoaded] = useState(false);

  useEffect(() => {
    setBannerLoaded(false);
  }, [safeBanner]);

  const containerRef = useRef<HTMLDivElement>(null);

  const { arm: armMenuClose, cancel: cancelMenuClose } = useDismissTimeout(() => {
    setMenuOpen(false);
  });

  useEffect(() => {
    if (!menuOpen) return;

    function handleKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    }

    function handleOutsideClick(e: MouseEvent): void {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('click', handleOutsideClick);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('click', handleOutsideClick);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) {
      setHovered(false);
    }
  }, [menuOpen]);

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

  function toggleMenu(e: React.MouseEvent): void {
    e.stopPropagation();
    setMenuOpen((open) => !open);
    cancelMenuClose();
  }

  return (
    <div
      ref={containerRef}
      className="sidebar__space-header-container"
      onMouseLeave={() => { if (menuOpen) armMenuClose(1500); }}
      onMouseEnter={cancelMenuClose}
    >
      <div className={`sidebar__space-header${safeBanner ? ' sidebar__space-header--banner' : ' sidebar__space-header--minimal'}${menuOpen ? ' sidebar__space-header--open' : ''}`}>
        {safeBanner && (
          <img
            key={safeBanner}
            ref={(el) => { if (el?.complete && el.naturalWidth > 0 && !bannerLoaded) setBannerLoaded(true); }}
            src={safeBanner}
            alt=""
            decoding="async"
            className={`sidebar__space-header-banner-img${bannerLoaded ? ' sidebar__space-header-banner-img--loaded' : ''}`}
            onLoad={() => setBannerLoaded(true)}
          />
        )}

        {noSpaces ? (
          <div className="space-header__empty">
            <span className="space-header__empty-hint">No spaces yet</span>
            <div className="space-header__empty-actions">
              <button className="btn btn--primary space-header__empty-btn" onClick={onCreateSpace}>
                Create Space
              </button>
              <button className="btn btn--ghost space-header__empty-btn" onClick={onJoinSpace}>
                Join Space
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="space-header__title-row"
            onClick={toggleMenu}
            title={menuOpen ? 'Close space menu' : 'Open space menu'}
            aria-expanded={menuOpen}
          >
            <span className={`space-header__name${!activeSpace ? ' space-header__name--empty' : ''}`}>
              {copied ? (
                <span className="space-header__name--code" style={{ color: 'var(--green)' }}>copied</span>
              ) : hovered && typedCode ? (
                <span className="space-header__name--code">{typedCode}</span>
              ) : (
                activeSpace?.name ?? 'Create / Join Space'
              )}
            </span>
            <span className="space-header__chevron-wrap">
              <ChevronDown className="space-header__chevron" size={16} />
            </span>
          </button>
        )}
      </div>

      <SpaceManagePanel
        open={menuOpen}
        activeSpace={activeSpace}
        otherSpaces={otherSpaces}
        myUserId={myUserId}
        canLockSpace={canLockSpace}
        spaceLocked={spaceLocked}
        onToggleSpaceLock={onToggleSpaceLock}
        onSpaceSettings={onSpaceSettings}
        onDeleteSpace={onDeleteSpace}
        onSelectSpace={onSelectSpace}
        onCreateSpace={onCreateSpace}
        onJoinSpace={onJoinSpace}
        onClose={() => setMenuOpen(false)}
        onHoverCopyCode={setHovered}
        onCopyCode={() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      />
    </div>
  );
}
