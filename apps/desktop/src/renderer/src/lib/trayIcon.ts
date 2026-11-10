import logoUrl from '../assets/chickadee-logo.svg';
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
