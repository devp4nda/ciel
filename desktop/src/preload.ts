import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('desktopOffice', {
  isDesktop: true,
  platform: process.platform,
  pickWorkspaceFolder: (defaultPath?: string): Promise<string | null> =>
    ipcRenderer.invoke('office:pick-workspace-folder', defaultPath),
  openExternalUrl: (url: string): Promise<void> => ipcRenderer.invoke('office:open-external-url', url),
});
