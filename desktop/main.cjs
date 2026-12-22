const { app, BrowserWindow, dialog, ipcMain, shell, utilityProcess, session } = require('electron');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const token = randomBytes(32).toString('hex');
let backend, win, origin, closing = false, checking = false;
const demo = process.argv.includes('--demo');
app.setName('Muzer Desktop');
app.setAppUserModelId('Chezburber.Muzer.Desktop');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { win?.restore(); win?.focus(); });
  app.whenReady().then(start).catch(fail);
}
function fail(error) {
  if (closing) return;
  closing = true;
  console.error(error);
  dialog.showErrorBox('Muzer could not continue', error.message);
  app.quit();
}
function start() {
  const profile = app.getPath('userData');
  const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const ffmpegCandidates = [
    path.join(root, 'bin', ffmpegName),
    process.env.FFMPEG_PATH || '',
    path.join(root, 'node_modules', 'ffmpeg-static', ffmpegName),
  ];
  const ffmpeg = ffmpegCandidates.find(candidate => candidate && fs.existsSync(candidate)) || '';
  backend = utilityProcess.fork(path.join(__dirname, 'service.cjs'), [], {
    serviceName: 'Muzer library',
    cwd: root,
    env: {
      ...process.env, HOST: '127.0.0.1', MUZER_DESKTOP_TOKEN: token,
      MUZER_ROOT: root, MUZER_NATIVE_DB: '1', MUZER_DEMO_ONLY: demo ? '1' : '0',
      MUZER_DEMO_OUTPUT: path.join(profile, 'demo-exports'),
      MUZER_STATE_DIR: path.join(profile, demo ? 'demo-state' : 'library-state'),
      FFMPEG_PATH: ffmpeg,
    },
  });
  backend.on('exit', code => fail(new Error('Library service stopped (' + code + '). Please restart Muzer.')));
  backend.on('message', message => {
    if (message.port && !win) openWindow(message.port);
    if ('busy' in message && checking) {
      checking = false;
      if (message.busy) {
        dialog.showMessageBox(win, { message: 'A library operation is still running. Wait for it to finish before closing Muzer.' });
      } else {
        closing = true;
        app.quit();
      }
    }
  });
}
function parseUrl(value) {
  try { return new URL(value); } catch { return null; }
}

function isRepoUrl(target) {
  return Boolean(target && target.origin === 'https://github.com' && /^\/MadZombie83\/Muzer(?:[/?#]|$)/.test(target.pathname + target.search + target.hash));
}

function openWindow(port) {
  origin = 'http://127.0.0.1:' + port;
  const ses = session.fromPartition('muzer');
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    const target = parseUrl(details.url);
    if (target && target.origin === origin) details.requestHeaders['X-Muzer-Session'] = token;
    cb({ requestHeaders: details.requestHeaders });
  });
  win = new BrowserWindow({
    width: 1400, height: 920, minWidth: 900, minHeight: 640,
    backgroundColor: '#F1F3F7', title: 'Muzer', autoHideMenuBar: true,
    icon: path.join(root, 'dist', 'muzer-icon.png'),
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs') },
  });
  win.removeMenu();
  const guardNavigation = (event, url) => {
    const target = parseUrl(url);
    if (!target || target.origin !== origin) event.preventDefault();
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  win.webContents.setWindowOpenHandler(({url}) => {
    const target = parseUrl(url);
    if (!target) return { action: 'deny' };
    if (isRepoUrl(target)) shell.openExternal(target.href);
    if (target.origin === origin && target.pathname.startsWith('/legal-files/')) {
      const viewer = new BrowserWindow({ parent: win, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      viewer.webContents.on('will-navigate', guardNavigation);
      viewer.webContents.on('will-redirect', guardNavigation);
      viewer.loadURL(target.href);
    }
    return { action: 'deny' };
  });
  ipcMain.handle('muzer:folder', async (event, purpose) => {
    if (!win || event.senderFrame !== win.webContents.mainFrame || demo || !event.senderFrame) throw Error('Folder access unavailable');
    const sender = parseUrl(event.senderFrame.url);
    if (!sender || sender.origin !== origin) throw Error('Folder access unavailable');
    const title = { music: 'Choose music folder', output: 'Choose destination', recovery: 'Choose recovery folder' }[purpose];
    if (typeof title !== 'string') throw Error('Invalid folder selection');
    const result = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
    return { cancelled: result.canceled, path: result.filePaths[0] || '' };
  });
  win.on('close', event => {
    if (!closing) {
      event.preventDefault();
      if (!checking) { checking = true; backend.postMessage('closing'); }
    }
  });
  win.loadURL(origin).catch(fail);
}
app.on('will-quit', () => { closing = true; backend?.kill(); });
