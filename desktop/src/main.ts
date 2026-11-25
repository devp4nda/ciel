import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { createOfficeServer, type OfficeAppContext } from '@mao/server/app';

app.setName('Ciel');

let mainWindow: BrowserWindow | null = null;
let serverCtx: OfficeAppContext | null = null;
let expectedAppOrigin: string | null = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function assertTrustedIpcSender(event: IpcMainInvokeEvent): void {
  const frameUrl = event.senderFrame?.url;
  if (!expectedAppOrigin || !frameUrl) {
    throw new Error('Unauthorized IPC caller: missing sender origin.');
  }
  let parsed: URL;
  try {
    parsed = new URL(frameUrl);
  } catch {
    throw new Error('Unauthorized IPC caller: invalid URL.');
  }
  if (parsed.origin !== expectedAppOrigin) {
    throw new Error(`Unauthorized IPC caller origin: ${parsed.origin}`);
  }
}

function resolvePaths() {
  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  const dbPath = path.join(dataDir, 'office.db');
  const defaultWorkspacePath = path.join(dataDir, 'sandbox-workspace');

  fs.mkdirSync(defaultWorkspacePath, { recursive: true });
  const readmePath = path.join(defaultWorkspacePath, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      '# Ciel Sandbox Workspace\n\nDefault safe target folder for Ciel multi-agent orchestration missions.\n',
      'utf8',
    );
  }

  const distDir = __dirname;
  const staticClientDir = path.join(distDir, 'client');
  const preloadPath = path.join(distDir, 'preload.cjs');
  const iconPath = path.join(distDir, '..', 'assets', 'icon.png');

  return { dataDir, dbPath, defaultWorkspacePath, staticClientDir, preloadPath, iconPath };
}

async function startDesktopApp() {
  const paths = resolvePaths();

  serverCtx = await createOfficeServer({
    dbPath: paths.dbPath,
    dataDir: paths.dataDir,
    defaultWorkspacePath: paths.defaultWorkspacePath,
    staticClientDir: paths.staticClientDir,
    devOriginBootstrap: false,
    allowedOrigins: [],
    codexExecutable: process.env.CIEL_CODEX_PATH || undefined,
  });

  const address = await serverCtx.app.listen({ host: '127.0.0.1', port: 0 });
  const appUrl = address.startsWith('http') ? address : `http://127.0.0.1:${address}`;
  expectedAppOrigin = new URL(appUrl).origin;

  // Reconcile cached SQLite profile statuses against real `codex login status` on startup
  void serverCtx.profileManager.refreshAllStatuses().catch(() => {});

  ipcMain.handle('office:get-session-token', (event) => {
    assertTrustedIpcSender(event);
    if (!serverCtx) {
      throw new Error('Ciel server is not ready.');
    }
    return serverCtx.issueSessionToken();
  });

  ipcMain.handle('office:pick-workspace-folder', async (event, defaultPath?: string) => {
    assertTrustedIpcSender(event);
    const owner = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const res = await dialog.showOpenDialog(owner as BrowserWindow, {
      title: 'Ciel — Select Local Workspace Folder',
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : paths.defaultWorkspacePath,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('office:open-external-url', async (event, url: string) => {
    assertTrustedIpcSender(event);
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Ciel — Multi-Agent Office',
    backgroundColor: '#f2e5c6',
    autoHideMenuBar: true,
    icon: fs.existsSync(paths.iconPath) ? paths.iconPath : undefined,
    webPreferences: {
      preload: paths.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      if (expectedAppOrigin && new URL(targetUrl).origin === expectedAppOrigin) {
        return;
      }
    } catch {
      // Fall through to deny
    }
    event.preventDefault();
  });

  await mainWindow.loadURL(appUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  startDesktopApp().catch((err) => {
    dialog.showErrorBox(
      'Ciel — Startup Error',
      err instanceof Error ? `${err.message}\n\n${err.stack ?? ''}` : String(err),
    );
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void startDesktopApp();
    }
  });
});

let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting || !serverCtx) return;
  e.preventDefault();
  quitting = true;
  try {
    await serverCtx.closeAll();
  } finally {
    serverCtx = null;
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
