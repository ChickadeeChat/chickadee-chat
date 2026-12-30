// Electron main for both bench processes: the sharer under test, and the viewers with the window being shared.
// Launched by run.mjs, never directly.
const { app, BrowserWindow, session, screen } = require('electron');
const path = require('path');
const { WebSocket } = require('ws');

const arg = (name) => process.argv.find((a) => a.startsWith(`--bench-${name}=`))?.split('=')[1];
const role = arg('role');

app.whenReady().then(async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${arg('port')}/${role}-main`);
  await new Promise((r) => ws.on('open', r));
  ws.on('close', () => app.exit(0));

  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => cb({ video: { id: arg('source'), name: 'source' } }));
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadFile(path.join(__dirname, `${role}.html`));

  let source;
  if (role === 'view') {
    const { bounds, scaleFactor } = screen.getPrimaryDisplay();
    // One column stays on screen because DWM stops composing a window that is fully off it.
    const rect = { x: bounds.width - 1, y: 0, width: Math.round(1920 / scaleFactor), height: Math.round(1080 / scaleFactor) };
    const src = new BrowserWindow({ ...rect, show: false, frame: false, thickFrame: false, focusable: false, skipTaskbar: true, webPreferences: { backgroundThrottling: false } });
    await src.loadFile(path.join(__dirname, 'source.html'));
    src.showInactive();
    src.setBounds(rect);
    // The trailing id marks a window of the capturing process, which the sharer is not.
    source = src.getMediaSourceId().replace(/:\d+$/, ':0');
  }

  ws.on('message', async (raw) => {
    const { id, code } = JSON.parse(raw);
    try {
      ws.send(JSON.stringify({ id, ok: await win.webContents.executeJavaScript(code, true) }));
    } catch (err) {
      ws.send(JSON.stringify({ id, err: String(err) }));
    }
  });
  ws.send(JSON.stringify({ ready: true, source, versions: { electron: process.versions.electron, chrome: process.versions.chrome } }));
});
