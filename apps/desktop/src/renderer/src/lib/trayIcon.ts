import logoUrl from '../assets/chickadee-logo.svg';
import type { ThumbarIcons } from '../../../ipc/channels';
import { DEFAULT_UI_ACCENT } from './userColors';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Rasterize the Chickadee logo into a PNG data URL for the system tray. Drawn
 * at the logo's full square viewBox (no crop) so it isn't distorted.
 */
export async function generateTrayIcon(size = 32): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  try {
    const img = await loadImage(logoUrl);
    ctx.imageSmoothingQuality = 'high';
    
    // Calculate aspect ratio preserving dimensions
    const scale = Math.min(size / img.width, size / img.height);
    const scaledWidth = img.width * scale;
    const scaledHeight = img.height * scale;
    
    // Center it
    const x = (size - scaledWidth) / 2;
    const y = (size - scaledHeight) / 2;
    
    ctx.drawImage(img, x, y, scaledWidth, scaledHeight);
  } catch {
    return '';
  }
  return canvas.toDataURL('image/png');
}

/**
 * Generate a small Deep Amber circle badge with a near-black number count inside.
 * Returns a PNG data URL suitable for a Windows taskbar overlay icon.
 */
export function generateBadgeOverlay(count: number, size = 16): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  // A CPU canvas: a GPU one stalls toDataURL on a readback, ~10x slower (measured), on every unread line while unfocused.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  // The brand orange, not the UI accent: orange owns "attention/live"; a red badge reads "error"
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = DEFAULT_UI_ACCENT;
  ctx.fill();

  // Near-black count (poster black-on-orange; white on Deep Amber fails contrast)
  ctx.fillStyle = '#070d0d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  
  const text = count > 99 ? '99+' : String(count);
  // Scale down font for longer text
  ctx.font = `bold ${text.length > 2 ? '7px' : '9px'} sans-serif`;
  
  // Minor vertical adjustment to align numbers beautifully
  ctx.fillText(text, size / 2, size / 2 + 0.5);

  return canvas.toDataURL('image/png');
}

/** Lucide's Mic, MicOff, Headphones and HeadphoneOff paths (24-unit viewBox), the control bar's own glyphs. */
const THUMBAR_GLYPHS: Record<keyof ThumbarIcons['dark'], string[]> = {
  mic: ['M12 19v3', 'M19 10v2a7 7 0 0 1-14 0v-2', 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z'],
  micOff: ['M12 19v3', 'M15 9.34V5a3 3 0 0 0-5.68-1.33', 'M16.95 16.95A7 7 0 0 1 5 12v-2', 'M18.89 13.23A7 7 0 0 0 19 12v-2', 'm2 2 20 20', 'M9 9v3a3 3 0 0 0 5.12 2.12'],
  headphones: ['M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3'],
  headphoneOff: ['M21 14h-1.343', 'M9.128 3.47A9 9 0 0 1 21 12v3.343', 'm2 2 20 20', 'M20.414 20.414A2 2 0 0 1 19 21h-1a2 2 0 0 1-2-2v-3', 'M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 2.636-6.364'],
};

/** The taskbar thumbnail's glyphs, which the tray shows too: white for a dark taskbar, ink for a light one; drawn once, as the app starts. */
export function generateThumbarIcons(size = 32): ThumbarIcons | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const draw = (paths: string[], ink: string): string => {
    ctx.clearRect(0, 0, 24, 24);
    ctx.strokeStyle = ink;
    for (const d of paths) ctx.stroke(new Path2D(d));
    return canvas.toDataURL('image/png');
  };
  const inked = (ink: string) => Object.fromEntries(Object.entries(THUMBAR_GLYPHS).map(([k, paths]) => [k, draw(paths, ink)])) as ThumbarIcons['dark'];
  return { dark: inked('#ffffff'), light: inked('#070d0d') };
}
