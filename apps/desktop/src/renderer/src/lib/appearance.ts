import { onSettingChange, readSetting } from './settings';
import { readSpace } from './spaceRecord';
import { DEFAULT_UI_ACCENT, resolveOnAccent } from './userColors';

/**
 * What the appearance settings do to the document: theme, motion, zoom, the
 * shell's accent and the self-camera mirror. Applied at import and on every change, so no component has to
 * be mounted (or re-render) for a write to take effect.
 */

const root = document.documentElement;

let stopMotionWatch: (() => void) | null = null;

// Resolved to a settled 'full' | 'reduced' on <html> so theme.css needs ONE
// reduced-motion rule block. 'system' tracks the OS preference live (Windows:
// Accessibility → Visual effects → Animation effects), so it flips without a restart.
function applyMotion(): void {
  stopMotionWatch?.();
  stopMotionWatch = null;
  const preference = readSetting('motionPreference');
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const apply = (): void => {
    const reduced = preference === 'system' ? mq.matches : preference === 'reduced';
    root.setAttribute('data-motion', reduced ? 'reduced' : 'full');
  };
  apply();
  if (preference !== 'system') return;
  mq.addEventListener('change', apply);
  stopMotionWatch = () => mq.removeEventListener('change', apply);
}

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

const applyTheme = (): void => root.setAttribute('data-theme', readSetting('theme'));
const applyZoom = (): void => window.chickadee?.setZoomFactor?.(readSetting('uiScale'));
const applyMirror = (): void => {
  root.toggleAttribute('data-mirror-camera', readSetting('mirrorCamera'));
};

applyTheme();
applyMotion();
applyZoom();
applyAccent();
applyMirror();

onSettingChange('theme', applyTheme);
onSettingChange('motionPreference', applyMotion);
onSettingChange('uiScale', applyZoom);
onSettingChange('mirrorCamera', applyMirror);
for (const key of ['uiAccentColor', 'useSpaceUiAccentColor', 'spaces', 'activeSpaceId'] as const) {
  onSettingChange(key, applyAccent);
}
