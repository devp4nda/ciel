import { type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountProfile, CreateProfileRequest, PipelineStageKey } from '@mao/shared';
import type { OfficeStore } from '../db/store.js';
import type { OfficeEventBus } from '../events/bus.js';
import {
  runCodexCommand,
  spawnCodexProcess,
  validateCodexHome,
  validateModelName,
  type CodexSpawnFn,
} from '../runtimes/codexLauncher.js';

export interface CommandRunnerResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
) => Promise<CommandRunnerResult>;

export function createDefaultCommandRunner(codexExecutable?: string): CommandRunner {
  return async (cmd, args, env) => {
    if (cmd !== 'codex') {
      throw new Error(`Refusing unexpected command executable: ${cmd}`);
    }
    return runCodexCommand(args, { env, timeoutMs: 8000, codexExecutable });
  };
}

export const defaultCommandRunner: CommandRunner = createDefaultCommandRunner();

export class CodexProfileManager {
  private activeLogins = new Map<string, ChildProcess>();

  constructor(
    private store: OfficeStore,
    private bus: OfficeEventBus,
    private runner: CommandRunner = defaultCommandRunner,
    private spawnFn: CodexSpawnFn = spawnCodexProcess,
    private codexExecutable?: string,
  ) {}

  list(): AccountProfile[] {
    return this.store.listProfiles();
  }

  getActiveProfile(): AccountProfile | null {
    return this.store.getActiveProfile();
  }

  setActive(profileId: string): AccountProfile {
    const activated = this.store.setActiveProfile(profileId);
    this.bus.emitProfiles(this.store.listProfiles(), activated.id);
    this.bus.emitFeed('ACCOUNTS', `Switched active account to ${activated.label}.`, 'accounts', 'info');
    return activated;
  }

  create(req: CreateProfileRequest): AccountProfile {
    const existing = this.store.listProfiles();
    if (existing.length >= 3) {
      throw new Error('Ciel supports up to 3 saved ChatGPT Plus account slots.');
    }
    const model = req.model?.trim() ? validateModelName(req.model) : 'gpt-5.4';
    const id = `plus-${crypto.randomUUID().slice(0, 6)}`;
    const created = this.store.createProfile({
      id,
      label: req.label.trim() || `ChatGPT Plus #${existing.length + 1}`,
      department: req.department?.trim() || 'Standby Backup',
      slotIndex: req.slotIndex,
      assignedStages: req.assignedStages,
      model,
    });
    const active = this.store.getActiveProfile();
    this.bus.emitProfiles(this.store.listProfiles(), active?.id ?? null);
    this.bus.emitFeed('ACCOUNTS', `Added standby account slot "${created.label}"`, 'accounts', 'info');
    return created;
  }

  update(
    profileId: string,
    patch: Partial<{ label: string; department: string; assignedStages: PipelineStageKey[]; model: string }>,
  ): AccountProfile {
    const sanitizedPatch = { ...patch };
    if (sanitizedPatch.model !== undefined) {
      sanitizedPatch.model = validateModelName(sanitizedPatch.model);
    }
    const updated = this.store.updateProfile(profileId, sanitizedPatch);
    if (!updated) throw new Error(`Account profile not found: ${profileId}`);
    const active = this.store.getActiveProfile();
    this.bus.emitProfiles(this.store.listProfiles(), active?.id ?? null);
    return updated;
  }

  async refreshAuthStatus(profileId: string): Promise<AccountProfile> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error(`Account profile not found: ${profileId}`);

    const profilesRoot = path.join(this.store.dataDir, 'profiles');
    const codexHome = validateCodexHome(profile.codexHomeDir, profilesRoot);
    fs.mkdirSync(codexHome, { recursive: true });
    const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: codexHome };

    const res = await this.runner('codex', ['login', 'status'], env);
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const authJsonExists = fs.existsSync(path.join(profile.codexHomeDir, 'auth.json'));
    const hasPositiveAuth =
      res.ok &&
      /logged in|authenticated|chatgpt|api key/i.test(combined) &&
      !/not logged in|unauthenticated/i.test(combined);

    if (hasPositiveAuth) {
      const hintLine = combined
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => /logged in|authenticated|chatgpt|api key/i.test(l) && !/not logged in/i.test(l));
      const hint = hintLine?.slice(0, 80) || 'Signed in via ChatGPT Plus';
      const updated = this.store.updateProfile(profileId, {
        authStatus: 'authenticated',
        accountHint: hint,
        cooldownUntil: null,
        usageWindowPercentLeft: profile.usageWindowPercentLeft === 0 ? 100 : profile.usageWindowPercentLeft,
        lastError: null,
      })!;

      // Auto-activate if the currently active profile isn't authenticated yet
      const currentActive = this.store.getActiveProfile();
      if (!currentActive || currentActive.authStatus !== 'authenticated') {
        this.store.setActiveProfile(profileId);
      }

      const active = this.store.getActiveProfile();
      this.bus.emitProfiles(this.store.listProfiles(), active?.id ?? null);
      return this.store.getProfile(profileId) ?? updated;
    }

    const notInstalled = /enoent|not recognized|not found/i.test(combined);
    if (authJsonExists && notInstalled) {
      const updated = this.store.updateProfile(profileId, {
        authStatus: 'error',
        lastError: 'OpenAI Codex CLI is not installed on PATH. Run: npm install -g @openai/codex',
      })!;
      const active = this.store.getActiveProfile();
      this.bus.emitProfiles(this.store.listProfiles(), active?.id ?? null);
      return updated;
    }

    const updated = this.store.updateProfile(profileId, {
      authStatus: 'unauthenticated',
      accountHint: null,
      lastError: notInstalled
        ? 'Install @openai/codex first (npm install -g @openai/codex), then click Sign In.'
        : null,
    })!;
    const active = this.store.getActiveProfile();
    this.bus.emitProfiles(this.store.listProfiles(), active?.id ?? null);
    return updated;
  }

  async refreshAllStatuses(): Promise<AccountProfile[]> {
    const profiles = this.store.listProfiles();
    for (const p of profiles) {
      if (!this.activeLogins.has(p.id)) {
        await this.refreshAuthStatus(p.id);
      }
    }
    return this.store.listProfiles();
  }

  async startInteractiveLogin(profileId: string): Promise<{ started: boolean; message: string }> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error(`Account profile not found: ${profileId}`);

    if (this.activeLogins.has(profileId)) {
      return {
        started: true,
        message: 'A browser sign-in flow is already running for this account. Complete login in your browser.',
      };
    }

    const ver = await this.runner('codex', ['--version']);
    if (!ver.ok) {
      const errMsg = 'OpenAI Codex CLI is not installed. Run "npm install -g @openai/codex" to sign in.';
      this.store.updateProfile(profileId, { authStatus: 'error', lastError: errMsg });
      this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
      throw new Error(errMsg);
    }

    const profilesRoot = path.join(this.store.dataDir, 'profiles');
    const codexHome = validateCodexHome(profile.codexHomeDir, profilesRoot);
    fs.mkdirSync(codexHome, { recursive: true });
    this.store.updateProfile(profileId, { authStatus: 'logging_in', lastError: null });
    this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
    this.bus.emitFeed(
      profile.label,
      `Launching official codex login inside isolated profile (${path.basename(codexHome)})…`,
      'accounts',
      'info',
    );

    const child = this.spawnFn(['login'], {
      env: { ...process.env, CODEX_HOME: codexHome },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
      codexExecutable: this.codexExecutable,
    });

    this.activeLogins.set(profileId, child);

    let outputLog = '';
    child.stdout?.on('data', (d) => {
      outputLog += d.toString('utf8');
    });
    child.stderr?.on('data', (d) => {
      outputLog += d.toString('utf8');
    });

    child.on('error', (err) => {
      this.activeLogins.delete(profileId);
      this.store.updateProfile(profileId, {
        authStatus: 'error',
        lastError: `Failed to start codex login: ${err.message}`,
      });
      this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
    });

    child.on('exit', async (code) => {
      this.activeLogins.delete(profileId);
      if (code === 0) {
        await this.refreshAuthStatus(profileId);
        this.bus.emitFeed(profile.label, 'ChatGPT Plus sign-in verified!', 'accounts', 'success');
      } else {
        this.store.updateProfile(profileId, {
          authStatus: 'unauthenticated',
          lastError: outputLog.trim().slice(-240) || `codex login exited with code ${code}`,
        });
        this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
        this.bus.emitFeed(profile.label, 'ChatGPT Plus sign-in did not complete.', 'accounts', 'warning');
      }
    });

    return {
      started: true,
      message: 'Browser OAuth launched via official codex login. Complete sign-in with your ChatGPT Plus account.',
    };
  }

  async disconnect(profileId: string): Promise<AccountProfile> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error(`Account profile not found: ${profileId}`);

    const running = this.activeLogins.get(profileId);
    if (running) {
      running.kill();
      this.activeLogins.delete(profileId);
    }

    const authFile = path.join(profile.codexHomeDir, 'auth.json');
    if (fs.existsSync(authFile)) {
      fs.unlinkSync(authFile);
    }

    const updated = this.store.updateProfile(profileId, {
      authStatus: 'unauthenticated',
      accountHint: null,
      cooldownUntil: null,
      lastError: null,
      usageWindowPercentLeft: 100,
    })!;
    this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
    this.bus.emitFeed(profile.label, 'Disconnected ChatGPT Plus session (auth.json cleared).', 'accounts', 'info');
    return updated;
  }

  dispose(): void {
    for (const child of this.activeLogins.values()) {
      child.kill();
    }
    this.activeLogins.clear();
  }
}
