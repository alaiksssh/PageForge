const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, protocol, shell, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Log } = require('./log');
const { Store } = require('./store');
const { Files, isOpenable } = require('./files');
const { createHandler } = require('./protocol');
const { qpdfPath, protectPdf, unlockPdf, compressPdf } = require('./protect');
const { Welcome } = require('./welcome');
const { windowState, placeWindow } = require('./windowState');
const { Updater, startBlocked } = require('./updater');
const i18n = require('./i18n');
const { LANGUAGES } = require('../shared/i18n.mjs');

const { t } = i18n;

// PAGEFORGE_DATA keeps a check away from the real settings.
if (process.env.PAGEFORGE_DATA) app.setPath('userData', process.env.PAGEFORGE_DATA);
app.setAppUserModelId('local.pageforge.app');

protocol.registerSchemesAsPrivileged([
  { scheme: 'pageforge', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

const ICON = path.join(__dirname, '../ui/icon.png');
const RECENT = 12;
const SIGNATURES = 4;

// The bar of the window takes the colours of the background. Keep in sync with shared/themes.mjs.
const THEME_BARS = {
  grey: ['#161618', '#9A9AA3'], oled: ['#000000', '#8A8A8F'], ocean: ['#0A1628', '#7E93B0'],
  pastel: ['#15161E', '#9CA0B5'], mono: ['#0D0D0F', '#8B8B93'], light: ['#EEF0F3', '#5C6370'],
};
const THEME_IDS = new Set(['auto', ...Object.keys(THEME_BARS)]);
const ACCENT_IDS = new Set(['cyan', 'blue', 'violet', 'pink', 'red', 'orange', 'green', 'yellow', 'white']);

let win;
let log;
let settings;
let files;
let updater;
let welcome;
let shortcutsWindow = null;
let dirty = false; // The page has changes not saved: closing asks first.
let closing = false;
let pending = []; // Files asked for before the page was ready to open them.
let pageReady = false;

const themeBar = () => {
  const theme = settings?.data.theme === 'auto' ? (nativeTheme.shouldUseDarkColors ? 'grey' : 'light') : settings?.data.theme;
  return THEME_BARS[theme] || THEME_BARS.grey;
};

function paintBars() {
  const [color, symbolColor] = themeBar();
  if (shortcutsWindow && !shortcutsWindow.isDestroyed()) {
    shortcutsWindow.setBackgroundColor(color);
    shortcutsWindow.setTitleBarOverlay({ color, symbolColor, height: 46 });
  }
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(color);
  win.setTitleBarOverlay({ color, symbolColor, height: 51 });
}

const send = (channel, ...data) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...data);
};

function state() {
  return {
    version: app.getVersion(),
    theme: settings.data.theme || 'grey',
    accent: settings.data.accent || 'cyan',
    recent: (settings.data.recent || []).map((file) => ({ path: file, name: path.basename(file), here: fs.existsSync(file) })),
    signatures: settings.data.signatures || [],
    exportDpi: settings.data.exportDpi || 150,
    welcome: welcome.needed,
    update: updater?.status() || null,
    updateNotes: updater?.status() ? updater.notes : null,
  };
}

const publish = () => send('changed', state());

const trusted = (event) => event.senderFrame?.url.startsWith('pageforge://app/');

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) return { error: t('main.denied') };
    try {
      return { value: await fn(...args) };
    } catch (error) {
      return { error: error.message || String(error) };
    }
  });
}

/** The file goes to the top of the recent list. */
function remember(file) {
  settings.data.recent = [file, ...(settings.data.recent || []).filter((item) => item.toLowerCase() !== file.toLowerCase())].slice(0, RECENT);
  settings.save();
  publish();
}

/** Files given on the command line: by Windows ("Open with"), FileDeck or HubStation. */
const filesIn = (argv) => argv.slice(1).filter((arg) => !arg.startsWith('-') && isOpenable(arg) && fs.existsSync(arg))
  .map((arg) => path.resolve(arg));

function openFiles(list) {
  if (!list.length) return;
  if (!pageReady) pending.push(...list);
  else send('openFiles', list);
}

function registerIpc() {
  handle('state', () => state());
  handle('pageReady', () => {
    pageReady = true;
    const list = pending;
    pending = [];
    return list;
  });
  handle('pickFiles', async (kind) => {
    const filters = kind === 'pictures'
      ? [{ name: t('main.pictures'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }]
      : [{ name: t('main.pdfAndPictures'), extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }, { name: 'PDF', extensions: ['pdf'] }];
    const result = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters });
    return result.canceled ? [] : result.filePaths;
  });
  handle('readFile', async (file) => {
    const read = await files.read(file);
    if (read.ext === 'pdf') remember(read.path);
    return read;
  });
  handle('save', async (request) => {
    // A protected copy: qpdf encrypts the bytes made by the page before they are written.
    if (request?.protect) {
      request = { ...request, bytes: await protectPdf(qpdf(), request.bytes, request.protect, t), protect: undefined };
    }
    const saved = await files.save(request, { pickPath: (name, dir) => pickSavePath(name, dir) });
    if (saved.path) remember(saved.path);
    return saved;
  });
  // A protected source, opened with its password, without its protection, so that pdf-lib can write it.
  handle('unlockPdf', (bytes, password) => unlockPdf(qpdf(), bytes, password, t));
  handle('compressPdf', (bytes, options) => compressPdf(qpdf(), bytes, options, t));
  handle('pickFolder', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('writeFiles', (dir, list) => files.writeAll(dir, list));
  handle('reveal', (file) => {
    if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error(t('main.missing'));
    shell.showItemInFolder(file);
  });
  handle('forgetRecent', (file) => {
    settings.data.recent = (settings.data.recent || []).filter((item) => item !== file);
    settings.save();
    publish();
  });
  handle('print', () => new Promise((resolve, reject) => {
    // Windows' own print window, over the pictures of the pages that the page put in place.
    win.webContents.print({ silent: false, printBackground: false, margins: { marginType: 'none' } }, (done, reason) => {
      if (done || reason === 'cancelled' || reason === 'Print job canceled') resolve(done);
      else reject(new Error(t('main.printFailed', { reason })));
    });
  }));
  handle('setDirty', (value) => {
    dirty = Boolean(value);
  });
  handle('closeNow', () => {
    closing = true;
    win.close();
  });
  handle('setTitle', (text) => {
    win.setTitle(text ? `${text} - PageForge` : 'PageForge');
  });
  handle('addSignature', (data) => {
    if (typeof data !== 'string' || !/^data:image\/png;base64,/.test(data) || data.length > 3e6) throw new Error(t('main.badSignature'));
    settings.data.signatures = [data, ...(settings.data.signatures || []).filter((item) => item !== data)].slice(0, SIGNATURES);
    settings.save();
    publish();
  });
  handle('removeSignature', (index) => {
    settings.data.signatures = (settings.data.signatures || []).filter((_, i) => i !== index);
    settings.save();
    publish();
  });
  handle('setExportDpi', (dpi) => {
    settings.data.exportDpi = [72, 150, 300].includes(dpi) ? dpi : 150;
    settings.save();
  });
  handle('setTheme', (id) => {
    if (!THEME_IDS.has(id)) throw new Error(t('main.unknownTheme'));
    settings.data.theme = id;
    settings.save();
    paintBars();
    publish();
  });
  handle('setAccent', (id) => {
    if (!ACCENT_IDS.has(id)) throw new Error(t('main.unknownTheme'));
    settings.data.accent = id;
    settings.save();
    publish();
  });
  handle('setLanguage', (id) => {
    if (!LANGUAGES.some((language) => language.id === id)) throw new Error(t('main.unknownLanguage'));
    settings.data.language = id;
    settings.save();
    i18n.setLanguage(id);
  });
  // The page is built in one language: it asks for this once its document is saved, and opens the
  // same file again afterwards.
  handle('reload', () => {
    pageReady = false;
    win.loadURL(pageUrl('index.html'));
  });
  handle('welcomeDone', () => {
    welcome.done(t('welcome.fileText'));
    publish();
  });
  handle('showShortcuts', () => openShortcuts());
  handle('downloadUpdate', () => updater.download());
  handle('installUpdate', (want) => updater.install(want));
}

const qpdf = () => qpdfPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath });

async function pickSavePath(name, dir) {
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(dir || app.getPath('documents'), name),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  return result.canceled ? null : result.filePath;
}

function pageUrl(page) {
  const theme = encodeURIComponent(settings.data.theme || 'grey');
  const accent = encodeURIComponent(settings.data.accent || 'cyan');
  return `pageforge://app/ui/${page}?lang=${i18n.language()}&theme=${theme}&accent=${accent}`;
}

/** Shortcuts in a window of their own, which can stay open next to the app. */
function openShortcuts() {
  if (shortcutsWindow && !shortcutsWindow.isDestroyed()) {
    if (shortcutsWindow.isMinimized()) shortcutsWindow.restore();
    shortcutsWindow.focus();
    return;
  }
  const [color, symbolColor] = themeBar();
  shortcutsWindow = new BrowserWindow({
    title: t('shortcuts.window'),
    width: 560,
    height: 760,
    minWidth: 420,
    minHeight: 360,
    backgroundColor: color,
    icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color, symbolColor, height: 46 },
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  shortcutsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  shortcutsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  shortcutsWindow.on('closed', () => { shortcutsWindow = null; });
  shortcutsWindow.loadURL(pageUrl('shortcuts.html'));
}

function createWindow() {
  const [barColor, barSymbols] = themeBar();
  const primary = screen.getPrimaryDisplay();
  const areas = [primary, ...screen.getAllDisplays().filter((display) => display.id !== primary.id)].map((display) => display.workArea);
  const kept = settings.data.window;
  const place = placeWindow(kept, areas, { width: 900, height: 600 });
  win = new BrowserWindow({
    title: 'PageForge',
    width: 1360,
    height: 880,
    ...place,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: barColor,
    icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: barColor, symbolColor: barSymbols, height: 51 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level === 'error') log.write('PAGE', message, `(${String(sourceId).split('/').pop()}:${lineNumber})`);
  });
  win.on('unresponsive', () => log.write('WARN', 'The window stopped responding.'));
  win.once('ready-to-show', () => {
    if (place && kept.maximized) win.maximize();
    win.show();
  });
  win.on('close', (event) => {
    // Changes not saved: the page asks what to do, then closes the window itself (closeNow).
    if (dirty && !closing) {
      event.preventDefault();
      send('closeAsked');
      return;
    }
    settings.data.window = windowState(win);
    settings.save();
    shortcutsWindow?.close();
  });
  win.loadURL(pageUrl('index.html'));
}

if (!app.requestSingleInstanceLock() || startBlocked({ packaged: app.isPackaged, argv: process.argv })) {
  app.quit();
} else {
  log = new Log(path.join(app.getPath('userData'), 'logs'));
  log.captureConsole();
  log.captureCrashes();
  log.write('INFO', `Start: PageForge ${app.getVersion()}, Electron ${process.versions.electron}, Windows ${os.release()}`);
  app.on('render-process-gone', (_, contents, { reason, exitCode }) => {
    log.write('FATAL', `Page gone (${reason}, code ${exitCode}): ${contents.getURL().split('?')[0]}`);
  });

  // A PDF opened from the Explorer, FileDeck or HubStation while PageForge runs comes here.
  app.on('second-instance', (_, argv) => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    openFiles(filesIn(argv));
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const data = app.getPath('userData');
    fs.mkdirSync(data, { recursive: true });
    // PageForge was first built as DocStation: its settings (saved signatures above all) are taken over
    // once, by copy, so the old app keeps its own. A check (PAGEFORGE_DATA) never reads the real ones:
    // it may name a fake old file instead (PAGEFORGE_OLD_SETTINGS).
    const own = path.join(data, 'settings.json');
    const old = process.env.PAGEFORGE_DATA ? process.env.PAGEFORGE_OLD_SETTINGS
      : path.join(app.getPath('appData'), 'DocStation', 'settings.json');
    if (old && !fs.existsSync(own) && fs.existsSync(old)) {
      try {
        fs.copyFileSync(old, own, fs.constants.COPYFILE_EXCL);
      } catch {
        // No settings to take over is not a fault: PageForge starts with its defaults.
      }
    }
    settings = new Store(path.join(data, 'settings.json'), {}, { backups: 14 });
    welcome = new Welcome(data);
    i18n.setLanguage(settings.data.language);
    files = new Files({ t, trashItem: (file) => shell.trashItem(file) });
    protocol.handle('pageforge', createHandler());
    registerIpc();
    nativeTheme.on('updated', () => {
      if (settings.data.theme === 'auto') paintBars();
    });
    updater = new Updater({
      app,
      onChange: () => publish(),
      onProgress: (share) => send('updateProgress', share),
      busy: () => dirty,
    });
    pending = filesIn(process.argv);
    createWindow();
    updater.start();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    settings?.flush();
    log.write('INFO', 'Quit');
  });
}
