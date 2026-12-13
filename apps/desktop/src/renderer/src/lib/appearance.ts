import { onSettingChange, readSetting } from './settings';
import { readSpace } from './spaceRecord';
import { DEFAULT_UI_ACCENT, resolveOnAccent } from './userColors';

/**
 * What the appearance settings do to the document: theme, corner style, font, motion, zoom, the
 * shell's accent, chat and sidebar density and the self-camera mirror. Applied at import and on every change, so no component has to
 * be mounted (or re-render) for a write to take effect.
 */

const root = document.documentElement;

// A preference written to <html> as a settled value, so theme.css needs ONE rule block per
// value. 'system' tracks `query` live (Windows: Personalization → Colors for the theme,
// Accessibility → Visual effects → Animation effects for motion), so it flips without a restart.
function followSystem(query: string, read: () => boolean | 'system', apply: (on: boolean) => void): () => void {
  let stop: (() => void) | null = null;
  return () => {
    stop?.();
    stop = null;
    const preference = read();
    const mq = window.matchMedia(query);
    const run = (): void => apply(preference === 'system' ? mq.matches : preference);
    run();
    if (preference !== 'system') return;
    mq.addEventListener('change', run);
    stop = () => mq.removeEventListener('change', run);
  };
}

const applyMotion = followSystem(
  '(prefers-reduced-motion: reduce)',
  () => {
    const preference = readSetting('motionPreference');
    return preference === 'system' ? preference : preference === 'reduced';
  },
  (reduced) => root.setAttribute('data-motion', reduced ? 'reduced' : 'full'),
);

const applyTheme = followSystem(
  '(prefers-color-scheme: dark)',
  () => {
    const theme = readSetting('theme');
    return theme === 'system' ? theme : theme !== 'light';
  },
  (dark) => root.setAttribute('data-theme', !dark ? 'light' : readSetting('theme') === 'void' ? 'void' : 'dark'),
);

// The SHELL's accent only. Settings scopes `uiAccentColor` to itself (see
// SettingsModal), so following the Space and owning a personal color are
// independent choices rather than one overwriting the other.
function applyAccent(): void {
  const space = readSpace(readSetting('activeSpaceId'));
  const accent = (readSetting('useSpaceUiAccentColor') && space?.uiAccentColor) || readSetting('uiAccentColor') || DEFAULT_UI_ACCENT;
  if (accent.toLowerCase() === DEFAULT_UI_ACCENT) {
    root.style.removeProperty('--orange');
    root.style.removeProperty('--on-accent');
  } else {
    root.style.setProperty('--orange', accent);
    root.style.setProperty('--on-accent', resolveOnAccent(accent));
  }
}

const applyCorners = (): void => root.setAttribute('data-corners', readSetting('cornerStyle'));
const applyFont = (): void => root.setAttribute('data-font', readSetting('uiFont'));
const applyChatDensity = (): void => root.setAttribute('data-chat-density', readSetting('chatDensity'));
const applySidebarDensity = (): void => root.setAttribute('data-sidebar-density', readSetting('sidebarDensity'));
const applyZoom = (): void => window.chickadee?.setZoomFactor?.(readSetting('uiScale'));
const applyMirror = (): void => {
  root.toggleAttribute('data-mirror-camera', readSetting('mirrorCamera'));
};

applyTheme();
applyCorners();
applyFont();
applyMotion();
applyZoom();
applyAccent();
applyChatDensity();
applySidebarDensity();
applyMirror();

onSettingChange('theme', applyTheme);
onSettingChange('cornerStyle', applyCorners);
onSettingChange('uiFont', applyFont);
onSettingChange('motionPreference', applyMotion);
onSettingChange('uiScale', applyZoom);
onSettingChange('mirrorCamera', applyMirror);
onSettingChange('chatDensity', applyChatDensity);
onSettingChange('sidebarDensity', applySidebarDensity);
for (const key of ['uiAccentColor', 'useSpaceUiAccentColor', 'spaces', 'activeSpaceId'] as const) {
  onSettingChange(key, applyAccent);
}
