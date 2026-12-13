import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { app } from 'electron';
import { handleInvoke } from './ipcHandle';
import { showNotification } from './notifications';
import { autoUpdater } from 'electron-updater';
import type { UpdateSnapshot } from '../ipc/channels';
import { getMainWindow, pushToRenderer } from './mainWindow';
import { getSettings } from './settings';
import { updateFeedUrl } from './config';

/** There is no "installed app" for the portable .exe to replace. electron-builder sets this env var for portable launches. */
function isPortable(): boolean {
  return Boolean(process.env['PORTABLE_EXECUTABLE_FILE']);
}

const STARTUP_CHECK_DELAY_MS = 10_000;
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

// Distinguishes a user-clicked "Check for Updates" (Settings/About) from the
// silent background checks; only the manual path gets "you're up to date" /
// error feedback; a silent check that finds nothing stays silent.
let manualCheckPending = false;
// The one update state, pushed whole; kept for a renderer that loads later: the polls stop once an update is found, so nothing would tell it again.
let state: UpdateSnapshot | null = null;

// Once found, a check would fire 'update-available' again and demote a running or finished download; a failed download holds its error, so polls and a manual check retry it.
const found = (): boolean => (state?.status === 'available' || state?.status === 'downloading' || state?.status === 'downloaded') && !state.error;

function set(patch: Partial<UpdateSnapshot>): void {
  state = { status: 'checking', version: null, releaseNotes: null, error: null, ...state, ...patch };
  pushToRenderer('chickadee:update-changed', state);
}

// Host-only with no window: nobody is there to click Restart & Update.
const unattended = (): boolean => getSettings().hostOnly && !getMainWindow();

function startDownload(): void {
  // A second ask while one runs (the renderer's gate before its push lands) starts nothing: a running download's status is 'downloading'.
  if (state?.status !== 'available') return;
  set({ status: 'downloading', error: null });
  // A failure also arrives as 'error' (electron-updater dispatches it before rejecting), which tells the card.
  autoUpdater.downloadUpdate().catch((err: unknown) => {
    console.error('autoUpdater: downloadUpdate failed', err);
  });
}

// Silent, or the assisted installer shows its progress and Finish pages and ignores --force-run.
function installUpdate(): void {
  autoUpdater.quitAndInstall(true, true);
}

/** A window that closed after the update was found never answers its card, so this carries it on. */
export function resumeUnattendedUpdate(): void {
  if (!unattended()) return;
  if (state?.status === 'available') startDownload();
  else if (state?.status === 'downloaded') installUpdate();
}

function checkForUpdates(): void {
  if (found()) return;
  autoUpdater.checkForUpdates().catch((err: unknown) => {
    console.error('autoUpdater: checkForUpdates failed', err);
  });
}

export function configureAutoUpdate(): void {
  // In every build, so the renderer's ask on mount never meets "No handler registered".
  handleInvoke('chickadee:update-state', () => state);
  if (!app.isPackaged || isPortable() || !updateFeedUrl()) return;

  // The renderer asks for the download once the user is out of a room, so main never pulls bytes on its own while a window is open.
  autoUpdater.autoDownload = false;
  // Falls back to installing on quit if the user never clicks "Restart & Update": the update still lands next time the app closes.
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    if (manualCheckPending) set({ status: 'checking', error: null });
  });
  autoUpdater.on('update-available', (info) => {
    // releaseNotes is the CHANGELOG section electron-builder embedded in
    // latest.yml (releaseInfo.releaseNotesFile). It is typed
    // string | ReleaseNoteInfo[] | null: the array shape only appears under
    // autoUpdater.fullChangelog, which stays OFF deliberately: turning it on
    // makes electron-updater ignore our latest.yml notes and scrape the releases
    // Atom feed instead, whose <content> is rendered HTML and would need a
    // second, tag-stripping parser. Narrowed here so only the format
    // parseChangelog() reads can ever reach the renderer.
    set({
      status: 'available',
      version: info.version,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
      error: null,
    });
    manualCheckPending = false;
    if (unattended()) startDownload();
  });
  autoUpdater.on('update-not-available', () => {
    if (manualCheckPending) set({ status: 'not-available', error: null });
    manualCheckPending = false;
  });
  autoUpdater.on('error', (err) => {
    console.error('autoUpdater error', err);
    // A failed download too, whatever started it: the card would otherwise sit on "downloading" and never retry.
    const failed = state?.status === 'downloading';
    // A failed download goes back to 'available' holding the error, which holds the renderer's gate and resumes the polls: the next 'update-available' is what retries it; a failed check is About's 'error'.
    if (manualCheckPending || failed) set({ status: failed ? 'available' : 'error', error: err.message });
    manualCheckPending = false;
  });
  autoUpdater.on('update-downloaded', (info) => {
    set({ status: 'downloaded', version: info.version });
    if (unattended()) installUpdate();
  });

  handleInvoke('chickadee:check-for-updates', () => {
    // A manual click re-checks whatever the background poll decided, except while an update is found, which a check would demote; the renderer already holds that state.
    if (found()) return;
    manualCheckPending = true;
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.error('autoUpdater: checkForUpdates failed', err);
    });
  });
  handleInvoke('chickadee:download-update', () => {
    startDownload();
  });
  handleInvoke('chickadee:install-update', async () => {
    const toast = showNotification({ id: 'update', title: 'Updating Chickadee Chat', body: 'It reopens on its own when done.' });
    // A shown toast outlives the app and covers the installer's windowless gap; quitting first can drop it.
    await Promise.race([once(toast, 'show'), once(toast, 'failed'), delay(1000)]);
    installUpdate();
  });

  setTimeout(checkForUpdates, STARTUP_CHECK_DELAY_MS);
  setInterval(checkForUpdates, RECHECK_INTERVAL_MS);
}
