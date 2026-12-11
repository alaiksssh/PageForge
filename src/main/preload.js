const { contextBridge, ipcRenderer, webUtils } = require('electron');

const methods = [
  'state', 'pageReady', 'pickFiles', 'readFile', 'save', 'pickFolder', 'writeFiles', 'reveal', 'forgetRecent', 'print',
  'setDirty', 'closeNow', 'setTitle', 'addSignature', 'removeSignature', 'setExportDpi',
  'setTheme', 'setAccent', 'setLanguage', 'reload', 'downloadUpdate', 'installUpdate',
  'unlockPdf', 'compressPdf', 'welcomeDone', 'showShortcuts',
];

// Resolves to { value } or { error }: rejected IPC promises would carry a technical prefix.
const api = Object.fromEntries(methods.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)]));

contextBridge.exposeInMainWorld('bridge', {
  ...api,
  // The paths of files dropped from the Explorer: only the preload may read them.
  pathsOf: (files) => files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),
  onChanged: (fn) => { ipcRenderer.on('changed', (_, data) => fn(data)); },
  // Files opened from the Explorer, FileDeck or HubStation while the window is open.
  onOpenFiles: (fn) => { ipcRenderer.on('openFiles', (_, list) => fn(list)); },
  // The window is being closed with changes not saved.
  onCloseAsked: (fn) => { ipcRenderer.on('closeAsked', () => fn()); },
  onUpdateProgress: (fn) => { ipcRenderer.on('updateProgress', (_, share) => fn(share)); },
});
