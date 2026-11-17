import path from 'node:path';
import { isSameOrInside, type PathApi } from './sharedFolderLogic';

/** The file under `root` that a chickadee://app URL names, or null: another host, the folder itself, or a path that leaves it. */
export function rendererFile(url: string, root: string, p: PathApi = path): string | null {
  let parsed: URL;
  let decoded: string;
  try {
    parsed = new URL(url);
    decoded = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (parsed.host !== 'app') return null;
  const file = p.resolve(root, '.' + decoded);
  return isSameOrInside(file, root, p) && file !== p.resolve(root) ? file : null;
}
