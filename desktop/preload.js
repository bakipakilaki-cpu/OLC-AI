const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('olcDesktop', {
  platform: process.platform,
  shortcut: process.platform === 'darwin' ? 'Cmd + Shift + S' : 'Win + Shift + S',
  apiInfo: () => ipcRenderer.invoke('olc:api-info'),
  db: (subPath, method, body) => ipcRenderer.invoke('olc:db', { subPath, method, body }),
  captureScreen: (opts) => ipcRenderer.invoke('olc:capture-screen', opts),
  selectFolder: () => ipcRenderer.invoke('olc:select-folder'),
  listFiles: (cwd, subDir) => ipcRenderer.invoke('olc:list-files', { cwd, subDir }),
  readFile: (cwd, filePath) => ipcRenderer.invoke('olc:read-file', { cwd, filePath }),
  writeFile: (cwd, filePath, content) => ipcRenderer.invoke('olc:write-file', { cwd, filePath, content }),
  saveMarkdown: (opts) => ipcRenderer.invoke('olc:save-md', opts),
  runTerminal: (command, cwd) => ipcRenderer.invoke('olc:run-terminal', { command, cwd }),
  runPrompt: (payload) => ipcRenderer.invoke('olc:run-prompt', payload),
  executeActions: (actions, cwd) => ipcRenderer.invoke('olc:execute-actions', { actions, cwd }),
  undoAction: (backupId) => ipcRenderer.invoke('olc:undo-action', backupId),
  extensionsList: () => ipcRenderer.invoke('olc:extensions-list'),
  extensionsSave: (extensions) => ipcRenderer.invoke('olc:extensions-save', extensions),
  extensionsSearchOpenVSX: (query) => ipcRenderer.invoke('olc:extensions-search-openvsx', query),
  extensionsImportLocal: () => ipcRenderer.invoke('olc:extensions-import-local'),
  geminiDetectAccount: () => ipcRenderer.invoke('olc:gemini-detect-account'),
  hideOverlay: () => ipcRenderer.send('olc:hide-overlay'),
  openMainWindow: () => ipcRenderer.send('olc:open-main'),
  onOverlayShown: (cb) => ipcRenderer.on('olc:overlay-shown', (_e, data) => cb(data))
});
