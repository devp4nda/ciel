export interface DesktopOfficeBridge {
  isDesktop: true;
  platform: string;
  getSessionToken: () => Promise<{ token: string; expiresAt: string }>;
  pickWorkspaceFolder: (defaultPath?: string) => Promise<string | null>;
  openExternalUrl: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    desktopOffice?: DesktopOfficeBridge;
  }
}
