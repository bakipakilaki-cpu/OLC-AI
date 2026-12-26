const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, dialog, desktopCapturer, session, safeStorage, systemPreferences, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const osControl = require('./os-control');

// Boot embedded local API & bridge server (works in both dev and packaged .dmg/.exe/.AppImage)
const packagedServer = path.join(process.resourcesPath || '', 'server', 'index.js');
const devServer = path.join(__dirname, '..', 'server', 'index.js');
// The token proves a request comes from this app, so web pages and other machines cannot drive the computer.
const localToken = require('crypto').randomBytes(32).toString('hex');
process.env.OLC_LOCAL_TOKEN = localToken;
process.env.HOST = '127.0.0.1';
const { ready: serverReady, session: userSession, userDb } = require(fs.existsSync(packagedServer) ? packagedServer : devServer);
const apiInfo = serverReady.then((port) => ({ url: `http://127.0.0.1:${port}`, token: localToken }));
apiInfo.catch((err) => console.error('OLC server did not start:', err.message));

// The sign-in is kept encrypted by the system keychain. Without one, it lasts until the app closes.
const sessionFile = () => path.join(app.getPath('userData'), 'session.bin');
userSession.store = {
  load() {
    try {
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(fs.readFileSync(sessionFile())) : null;
    } catch (_) {
      return null;
    }
  },
  save(refreshToken) {
    if (!refreshToken) return fs.rmSync(sessionFile(), { force: true });
    if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(sessionFile(), safeStorage.encryptString(refreshToken), { mode: 0o600 });
  }
};

let mainWindow = null;
let overlayWindow = null;
let tray = null;
let activeShortcut = process.platform === 'darwin' ? 'Command+Shift+S' : 'Super+Shift+S';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// The OLC arrow: a click-through window over the primary screen that shows where OLC points and clicks.
let cursorWindow = null;
let cursorReady = null;
let inputEndTimer = null;
let promptsRunning = 0;
let hiddenForInput = [];
let askedForAccessibility = false;

function showCursorWindow() {
  const { bounds } = screen.getPrimaryDisplay();
  if (!cursorWindow || cursorWindow.isDestroyed()) {
    cursorWindow = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      show: false,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    cursorWindow.setIgnoreMouseEvents(true);
    cursorWindow.setAlwaysOnTop(true, 'screen-saver');
    cursorWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    cursorReady = cursorWindow.loadFile(path.join(__dirname, 'cursor.html'));
  }
  cursorWindow.setBounds(bounds);
  if (!cursorWindow.isVisible()) cursorWindow.showInactive();
  return cursorReady;
}

// The arrow is only a picture, so a problem with it must never stop the click itself.
async function runInCursor(code) {
  if (!cursorWindow || cursorWindow.isDestroyed()) return;
  await Promise.race([cursorWindow.webContents.executeJavaScript(`Promise.resolve(${code}).then(() => 0)`).catch(() => {}), sleep(1200)]);
}

function inCursorWindow({ x, y }) {
  const origin = cursorWindow.getBounds();
  return { x: Math.round(x - origin.x), y: Math.round(y - origin.y) };
}

function endInput() {
  clearTimeout(inputEndTimer);
  runInCursor('olcHide()').then(() => sleep(250)).then(() => {
    if (!inputEndTimer && cursorWindow && !cursorWindow.isDestroyed()) cursorWindow.hide();
  });
  inputEndTimer = null;
  for (const win of hiddenForInput) if (!win.isDestroyed()) win.showInactive();
  hiddenForInput = [];
}

function endInputSoon(ms = 1500) {
  clearTimeout(inputEndTimer);
  // Between the steps of one request the arrow stays where it is.
  inputEndTimer = setTimeout(() => (promptsRunning ? endInputSoon(ms) : endInput()), ms);
}

osControl.hooks.screenSize = () => {
  const { size, scaleFactor } = screen.getPrimaryDisplay();
  return { width: size.width, height: size.height, scale: scaleFactor };
};

osControl.hooks.beforeInput = async () => {
  if (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false)) {
    if (!askedForAccessibility) {
      askedForAccessibility = true;
      systemPreferences.isTrustedAccessibilityClient(true);
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility').catch(() => {});
    }
    throw new Error(osControl.MAC_BLOCKED);
  }
  endInputSoon();
  // OLC's own windows would otherwise catch the click or the typing.
  const inTheWay = [overlayWindow, mainWindow].filter((w) => w && !w.isDestroyed() && w.isVisible() && !w.isMinimized());
  if (!inTheWay.length) return;
  hiddenForInput = [...new Set([...hiddenForInput, ...inTheWay])];
  inTheWay.forEach((w) => w.hide());
  if (process.platform === 'darwin') {
    // Hands the keyboard back to the app the user was in, then lets the arrow show again.
    app.hide();
    await sleep(150);
    app.show();
  }
  await sleep(200);
};

osControl.hooks.point = async (x, y) => {
  try {
    await Promise.race([showCursorWindow(), sleep(1500)]);
    const to = inCursorWindow({ x, y });
    const from = inCursorWindow(screen.getCursorScreenPoint());
    await runInCursor(`olcMove(${to.x}, ${to.y}, ${JSON.stringify(from)})`);
  } catch (_) {}
};

osControl.hooks.clicked = (x, y) => {
  if (!cursorWindow || cursorWindow.isDestroyed()) return;
  const p = inCursorWindow({ x, y });
  runInCursor(`olcClick(${p.x}, ${p.y})`);
  endInputSoon();
};

async function captureDesktopCleanly(hideMain = false) {
  // The model must see the screen without the arrow.
  const cursorWasVisible = cursorWindow && !cursorWindow.isDestroyed() && cursorWindow.isVisible();
  if (cursorWasVisible) cursorWindow.hide();
  const mainWasVisible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible();
  const overlayWasVisible = overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible();

  if (overlayWasVisible) overlayWindow.hide();
  if (hideMain && mainWasVisible) mainWindow.hide();
  if (cursorWasVisible || overlayWasVisible || (hideMain && mainWasVisible)) {
    await sleep(160);
  }

  let snap = null;
  try {
    const primary = screen.getPrimaryDisplay();
    const { width, height } = primary.size;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width, height }
    });
    // Clicks go to the primary screen, so the picture has to be of that one.
    const source = sources.find((s) => s.display_id === String(primary.id)) || sources[0];
    if (source && !source.thumbnail.isEmpty()) {
      const png = source.thumbnail.toPNG();
      snap = {
        imageBase64: png.toString('base64'),
        mimeType: 'image/png',
        width,
        height
      };
    }
  } catch (_) {}

  if (!snap) {
    try {
      snap = await osControl.captureScreen();
    } catch (err) {
      if (hideMain && mainWasVisible && mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
      if (overlayWasVisible && overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.show();
      throw err;
    }
  }

  if (hideMain && mainWasVisible && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
  }
  if (overlayWasVisible && overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.show();
  }
  return snap;
}

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (process.platform === 'darwin') app.focus({ steal: true });
    mainWindow.show();
    mainWindow.focus();
    mainWindow.moveTop();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    show: false,
    title: 'OLC Desktop',
    backgroundColor: '#181a1c',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'app.html'));
  mainWindow.once('ready-to-show', () => {
    if (process.platform === 'darwin') app.focus({ steal: true });
    mainWindow.show();
    mainWindow.focus();
    mainWindow.moveTop();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;

  const display = screen.getPrimaryDisplay();
  const { width } = display.workAreaSize;
  const winW = 660;
  const winH = 340;

  overlayWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: Math.round((width - winW) / 2),
    y: 42,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: true,
    show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadFile(path.join(__dirname, 'mini-overlay.html'));
  return overlayWindow;
}

async function toggleOverlay() {
  const win = createOverlayWindow();
  if (win.isVisible()) {
    win.hide();
    return;
  }

  let snap = null;
  try {
    snap = await captureDesktopCleanly(false);
  } catch (_) {}

  const display = screen.getPrimaryDisplay();
  const { width } = display.workAreaSize;
  win.setPosition(Math.round((width - 660) / 2), 42);
  win.show();
  win.focus();
  win.webContents.send('olc:overlay-shown', {
    shortcut: process.platform === 'darwin' ? 'Cmd + Shift + S' : 'Win + Shift + S',
    screenSize: snap ? { width: snap.width, height: snap.height } : display.size,
    screenshotBase64: snap ? snap.imageBase64 : null
  });
}

function registerShortcuts() {
  const primary = process.platform === 'darwin' ? 'Command+Shift+S' : 'Super+Shift+S';
  let ok = globalShortcut.register(primary, toggleOverlay);
  if (!ok && process.platform !== 'darwin') {
    activeShortcut = 'Alt+Shift+S';
    ok = globalShortcut.register(activeShortcut, toggleOverlay);
  } else {
    activeShortcut = primary;
  }
}

function createTray() {
  // macOS shows the "OLC" title; other systems need a picture.
  const icon = process.platform === 'darwin' ? nativeImage.createEmpty() : nativeImage.createFromPath(path.join(__dirname, 'tray.png'));
  tray = new Tray(icon);
  tray.setTitle('OLC');
  tray.setToolTip(`OLC Desktop (${activeShortcut})`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Quick Overlay (${activeShortcut})`, click: toggleOverlay },
      { label: 'Open OLC Desktop', click: createMainWindow },
      { type: 'separator' },
      { label: 'Quit OLC Desktop', click: () => app.quit() }
    ])
  );
}

ipcMain.handle('olc:capture-screen', async (_e, opts = {}) => {
  return captureDesktopCleanly(Boolean(opts?.hideMain));
});

ipcMain.handle('olc:select-folder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Select Coding Workspace Folder'
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  return { canceled: false, path: res.filePaths[0] };
});

ipcMain.handle('olc:list-files', async (_e, { cwd, subDir }) => {
  return osControl.listFiles(cwd, subDir || '.');
});

ipcMain.handle('olc:read-file', async (_e, { cwd, filePath }) => {
  return osControl.readFolderFile(cwd, filePath);
});

ipcMain.handle('olc:execute-actions', async (_e, { actions, cwd }) => {
  const list = Array.isArray(actions) ? actions : [actions];
  const results = [];
  for (const act of list) {
    results.push(await osControl.executeAction(act, { cwd }));
  }
  return results;
});

ipcMain.handle('olc:undo-action', async (_e, backupId) => {
  return osControl.undoFileAction(backupId);
});

ipcMain.handle('olc:run-terminal', async (_e, { command, cwd }) => {
  const os = require('os');
  const cmd = String(command || '').trim();
  const baseCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  if (/^cd(\s+.*)?$/i.test(cmd)) {
    const target = cmd.replace(/^cd\s*/i, '').trim() || os.homedir();
    const expanded = target.startsWith('~') ? path.join(os.homedir(), target.slice(1)) : target;
    const nextDir = path.resolve(baseCwd, expanded);
    if (!fs.existsSync(nextDir) || !fs.statSync(nextDir).isDirectory()) {
      return { ok: false, error: `Directory not found: ${nextDir}`, cwd: baseCwd };
    }
    return { ok: true, stdout: `Changed directory to ${nextDir}`, stderr: '', cwd: nextDir };
  }
  try {
    const out = await osControl.runCommand(cmd, baseCwd);
    return { ok: true, stdout: out.stdout, stderr: out.stderr, cwd: out.cwd || baseCwd };
  } catch (err) {
    return { ok: false, error: err.message, cwd: baseCwd };
  }
});

ipcMain.handle('olc:write-file', async (_e, { cwd, filePath, content }) => {
  try {
    return osControl.writeFolderFile(cwd, filePath, content ?? '', false);
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('olc:save-md', async (_e, { defaultName, content, cwd }) => {
  const os = require('os');
  const startDir = cwd && fs.existsSync(cwd) ? cwd : path.join(os.homedir(), 'Downloads');
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(startDir, defaultName || 'olc.md'),
    filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'All Files', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  fs.writeFileSync(res.filePath, String(content || ''), 'utf8');
  return { ok: true, filePath: res.filePath };
});

function getExtensionsDir() {
  const os = require('os');
  const dir = path.join(os.homedir(), '.olc-desktop', 'extensions');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

ipcMain.handle('olc:extensions-list', async () => {
  const dir = getExtensionsDir();
  const regPath = path.join(dir, 'registry.json');
  if (!fs.existsSync(regPath)) return { ok: true, extensions: [] };
  try {
    return { ok: true, extensions: JSON.parse(fs.readFileSync(regPath, 'utf8')) };
  } catch (_) {
    return { ok: true, extensions: [] };
  }
});

ipcMain.handle('olc:extensions-save', async (_e, extensions) => {
  const dir = getExtensionsDir();
  fs.writeFileSync(path.join(dir, 'registry.json'), JSON.stringify(extensions || [], null, 2), 'utf8');
  return { ok: true, dir };
});

ipcMain.handle('olc:extensions-search-openvsx', async (_e, query) => {
  try {
    const q = encodeURIComponent(String(query || '').trim() || 'theme');
    const resp = await fetch(`https://open-vsx.org/api/-/search?query=${q}&size=8`, {
      signal: AbortSignal.timeout(8000)
    });
    const data = await resp.json().catch(() => ({}));
    const list = (data.extensions || []).map((ext) => ({
      id: `${ext.namespace}.${ext.name}`,
      name: ext.displayName || ext.name,
      author: ext.namespace,
      version: ext.version || '1.0.0',
      description: ext.description || 'VS Code / OpenVSX Extension',
      source: 'openvsx',
      downloadUrl: ext.files?.download || null
    }));
    return { ok: true, extensions: list };
  } catch (err) {
    return { ok: false, error: err.message, extensions: [] };
  }
});

ipcMain.handle('olc:extensions-import-local', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'openDirectory'],
    filters: [{ name: 'VS Code / Antigravity Extension', extensions: ['vsix', 'json'] }],
    title: 'Import VSIX or Extension Folder'
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const target = res.filePaths[0];
  const stat = fs.statSync(target);
  const baseName = path.basename(target).replace(/\.(vsix|json)$/i, '');
  let ext = {
    id: `local.${baseName.toLowerCase().replace(/[^a-z0-9.-]/g, '-')}`,
    name: baseName,
    author: 'Local',
    version: '1.0.0',
    description: `Imported from ${path.basename(target)}`,
    source: 'local',
    enabled: true,
    prompt: `Follow ${baseName} extension conventions and tooling.`
  };
  if (stat.isDirectory()) {
    const pkgPath = path.join(target, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        ext = {
          id: `${pkg.publisher || 'local'}.${pkg.name || baseName}`,
          name: pkg.displayName || pkg.name || baseName,
          author: pkg.publisher || 'Local',
          version: pkg.version || '1.0.0',
          description: pkg.description || ext.description,
          source: 'local',
          enabled: true,
          prompt: `Follow ${pkg.displayName || pkg.name || baseName} extension conventions.`
        };
      } catch (_) {}
    }
  }
  return { ok: true, extension: ext };
});

ipcMain.handle('olc:gemini-detect-account', async () => {
  const os = require('os');
  const home = os.homedir();
  const oauthPath = path.join(home, '.gemini', 'oauth_creds.json');
  const accountsPath = path.join(home, '.gemini', 'google_accounts.json');
  let email = null;
  if (fs.existsSync(accountsPath)) {
    try {
      const acc = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
      email = acc?.active || null;
    } catch (_) {}
  }
  if (fs.existsSync(oauthPath)) {
    try {
      const creds = JSON.parse(fs.readFileSync(oauthPath, 'utf8'));
      if (creds?.access_token) {
        return { ok: true, found: true, source: 'Gemini CLI / Antigravity', email, token: creds.access_token };
      }
    } catch (_) {}
  }
  return { ok: true, found: false, email };
});

ipcMain.handle('olc:run-prompt', async (_e, payload) => {
  promptsRunning++;
  try {
    const { url, token } = await apiInfo;
    const resp = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OLC-Local': token },
      body: JSON.stringify(payload)
    });
    const raw = await resp.text();
    try {
      return JSON.parse(raw);
    } catch (_) {
      return { ok: false, error: raw || `Server HTTP ${resp.status}` };
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'Local server unavailable' };
  } finally {
    promptsRunning--;
  }
});

ipcMain.handle('olc:api-info', () => apiInfo);
ipcMain.handle('olc:db', (_e, { subPath, method, body }) => userDb(subPath, method, body));

ipcMain.on('olc:hide-overlay', () => {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
});

ipcMain.on('olc:open-main', () => {
  createMainWindow();
});

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture' || permission === 'microphone') {
      return callback(true);
    }
    callback(true);
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'media' || permission === 'audioCapture' || permission === 'microphone') return true;
    return true;
  });

  createMainWindow();
  createOverlayWindow();
  registerShortcuts();
  if (process.platform === 'darwin') createTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
