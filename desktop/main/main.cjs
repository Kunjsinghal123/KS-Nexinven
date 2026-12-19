const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const SERVER_URL = process.env.NEXINVEN_SERVER_URL || 'http://127.0.0.1:3000';

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    title: 'NEXINVEN ERP — Desktop Edition',
    backgroundColor: '#F4F7FC',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Restrict external navigation to prevent untrusted origins
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(SERVER_URL)) {
      event.preventDefault();
    }
  });

  win.loadURL(SERVER_URL);
}

app.whenReady().then(() => {
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Secure IPC: List installed Windows/OS printers
ipcMain.handle('nexinven:get-printers', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return [];
  return win.webContents.getPrintersAsync();
});

// Secure IPC: Print A4 or 80mm Thermal Receipt
ipcMain.handle('nexinven:print-receipt', async (event, options = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) throw new Error('Active window unavailable');

  return new Promise((resolve) => {
    win.webContents.print(
      {
        silent: Boolean(options.silent),
        printBackground: true,
        deviceName: typeof options.deviceName === 'string' ? options.deviceName : undefined,
      },
      (success, failureReason) => {
        resolve({ success, failureReason: failureReason || null });
      }
    );
  });
});

// Secure IPC: Native save file dialog (Tally XML / Backups / PDF)
ipcMain.handle('nexinven:save-file', async (_event, payload) => {
  const { defaultPath, content, encoding = 'utf8' } = payload || {};
  const result = await dialog.showSaveDialog({
    defaultPath: String(defaultPath || 'export.txt'),
  });
  if (result.canceled || !result.filePath) return { saved: false };
  fs.writeFileSync(result.filePath, Buffer.from(String(content || ''), encoding));
  return { saved: true, filePath: result.filePath };
});
