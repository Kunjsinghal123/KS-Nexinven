const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexinvenDesktop', {
  isDesktop: true,
  platform: process.platform,
  getPrinters: () => ipcRenderer.invoke('nexinven:get-printers'),
  printReceipt: (options) => ipcRenderer.invoke('nexinven:print-receipt', options),
  saveFile: (payload) => ipcRenderer.invoke('nexinven:save-file', payload),
});
