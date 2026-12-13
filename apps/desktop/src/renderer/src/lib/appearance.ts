import { paintedTheme } from '@chickadee/shared';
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
// value. `apply` gets the OS answer and resolves its own preference against it; the listener
// runs only while on 'system' (Windows: Personalization → Colors for the theme, Accessibility →
// Visual effects → Animation effects for motion), so it flips without a restart.
function followSystem(query: string, isSystem: () => boolean, apply: (systemOn: boolean) => void): () => void {
  let stop: (() => void) | null = null;
  return () => {
    stop?.();
    stop = null;
    const mq = window.matchMedia(query);
    const run = (): void => apply(mq.matches);
    run();
    if (!isSystem()) return;
    mq.addEventListener('change', run);
    stop = () => mq.removeEventListener('change', run);
  };
}

const applyMotion = followSystem(
  '(prefers-reduced-motion: reduce)',
  () => readSetting('motionPreference') === 'system',
  (reduce) => {
    const preference = readSetting('motionPreference');
    root.setAttribute('data-motion', preference === 'system' ? (reduce ? 'reduced' : 'full') : preference);
  },
);

const applyTheme = followSystem(
  '(prefers-color-scheme: dark)',
  () => readSetting('theme') === 'system',
  (dark) => root.setAttribute('data-theme', paintedTheme(readSetting('theme'), dark)),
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
