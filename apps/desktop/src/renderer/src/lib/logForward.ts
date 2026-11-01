// Side-effect module: forwards console.info/warn/error to main's rotating log.
type Level = 'info' | 'warn' | 'error';

const FLUSH_MS = 1000;
const BATCH_MAX = 200; // main's RENDERER_BATCH_MAX: it drops every line past it
let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (queue.length === 0) return;
  let lines = queue;
  queue = [];
  // warn/error flush at once, so only info lines can push a batch over the cap
  let drop = lines.length - BATCH_MAX;
  if (drop > 0) lines = lines.filter((line) => !(drop > 0 && line.startsWith('info ') && drop--));
  window.chickadee?.log(lines);
}

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack ?? arg.message;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

if (typeof window.chickadee?.log === 'function') {
  for (const level of ['info', 'warn', 'error'] as Level[]) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      queue.push(`${level} ${args.map(formatArg).join(' ')}`);
      if (level === 'info') timer ??= setTimeout(flush, FLUSH_MS);
      else flush();
    };
  }
  window.addEventListener('error', (e) => console.error('[window] error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => console.error('[window] unhandledrejection', e.reason));
  window.addEventListener('pagehide', flush);
}
