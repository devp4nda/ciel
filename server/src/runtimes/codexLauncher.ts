import { execFile, spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const MODEL_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;

export interface CodexCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export interface TrustedCodexCommand {
  command: string;
  prefixArgs: string[];
  extraEnv?: Record<string, string>;
}

export interface CodexSpawnOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  stdio?: StdioOptions;
  windowsHide?: boolean;
  codexExecutable?: string;
}

export type CodexSpawnFn = (args: string[], options: CodexSpawnOptions) => ChildProcess;

const FORBIDDEN_WRAPPER_EXTS = new Set(['.cmd', '.bat', '.ps1', '.vbs', '.vbe', '.jse', '.wsf', '.wsh']);
const SCRIPT_EXTS = new Set(['.js', '.mjs', '.cjs']);

export function validateModelName(model: string): string {
  const trimmed = model.trim();
  if (!trimmed || trimmed.includes('\0') || !MODEL_NAME_REGEX.test(trimmed)) {
    throw new Error(`Invalid Codex model identifier: ${JSON.stringify(model)}`);
  }
  return trimmed;
}

export function validateCodexHome(codexHomeDir: string, allowedParentDir?: string): string {
  if (!codexHomeDir || typeof codexHomeDir !== 'string' || codexHomeDir.includes('\0')) {
    throw new Error('Invalid CODEX_HOME directory.');
  }
  const resolved = path.resolve(codexHomeDir);
  if (allowedParentDir) {
    const resolvedParent = path.resolve(allowedParentDir);
    const rel = path.relative(resolvedParent, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`CODEX_HOME path must reside inside ${resolvedParent}`);
    }
    if (fs.existsSync(resolved) && fs.existsSync(resolvedParent)) {
      const realChild = fs.realpathSync(resolved);
      const realParent = fs.realpathSync(resolvedParent);
      const realRel = path.relative(realParent, realChild);
      if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
        throw new Error('CODEX_HOME symlink escape blocked.');
      }
    }
  }
  return resolved;
}

function resolveExplicitExecutable(candidatePath: string): TrustedCodexCommand {
  if (!candidatePath || candidatePath.includes('\0')) {
    throw new Error('Invalid Codex executable path.');
  }
  const resolved = path.resolve(candidatePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`Configured Codex executable does not exist: ${resolved}`);
  }
  const realTarget = fs.realpathSync(resolved);
  const ext = path.extname(realTarget).toLowerCase();
  if (FORBIDDEN_WRAPPER_EXTS.has(ext)) {
    throw new Error(`Refusing to execute shell wrapper script directly: ${realTarget}`);
  }
  if (SCRIPT_EXTS.has(ext)) {
    return {
      command: process.execPath,
      prefixArgs: [realTarget],
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
    };
  }
  return { command: realTarget, prefixArgs: [] };
}

/**
 * Parses an npm-generated .cmd shim on Windows to locate the underlying JS
 * entrypoint without ever spawning cmd.exe.
 */
export function resolveNpmCmdShimTarget(cmdShimPath: string): string | null {
  if (!fs.existsSync(cmdShimPath) || !fs.statSync(cmdShimPath).isFile()) return null;
  const shimDir = path.dirname(path.resolve(cmdShimPath));
  const content = fs.readFileSync(cmdShimPath, 'utf8');

  const dp0Match = content.match(/["']?%?(?:~?dp0|basedir)%?[\\/]+([^"'\r\n]+?\.(?:mjs|cjs|js))["']?/i);
  if (dp0Match?.[1]) {
    const candidate = path.resolve(shimDir, dp0Match[1].replace(/\//g, path.sep));
    const rel = path.relative(shimDir, candidate);
    if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return fs.realpathSync(candidate);
    }
  }

  const pkgJsonPath = path.join(shimDir, 'node_modules', '@openai', 'codex', 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
        bin?: string | Record<string, string>;
      };
      const relBin =
        typeof pkg.bin === 'string'
          ? pkg.bin
          : pkg.bin && typeof pkg.bin === 'object'
          ? pkg.bin.codex
          : undefined;
      if (relBin) {
        const pkgDir = path.dirname(pkgJsonPath);
        const candidate = path.resolve(pkgDir, relBin);
        const rel = path.relative(pkgDir, candidate);
        if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return fs.realpathSync(candidate);
        }
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  return null;
}

export function resolveTrustedCodexCommand(options?: {
  env?: NodeJS.ProcessEnv;
  explicitPath?: string;
}): TrustedCodexCommand {
  const env = options?.env ?? process.env;
  const explicit = options?.explicitPath?.trim() || env.CIEL_CODEX_PATH?.trim();
  if (explicit) {
    return resolveExplicitExecutable(explicit);
  }

  const pathEntries = (env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .map((p) => p.trim())
    .filter(Boolean);

  if (process.platform === 'win32') {
    const appDataNpm = env.APPDATA ? path.join(env.APPDATA, 'npm') : null;
    const dirs = appDataNpm && !pathEntries.includes(appDataNpm) ? [...pathEntries, appDataNpm] : pathEntries;

    for (const dir of dirs) {
      const exeCandidate = path.join(dir, 'codex.exe');
      if (fs.existsSync(exeCandidate) && fs.statSync(exeCandidate).isFile()) {
        return { command: fs.realpathSync(exeCandidate), prefixArgs: [] };
      }

      const cmdCandidate = path.join(dir, 'codex.cmd');
      if (fs.existsSync(cmdCandidate) && fs.statSync(cmdCandidate).isFile()) {
        const jsTarget = resolveNpmCmdShimTarget(cmdCandidate);
        if (jsTarget) {
          return {
            command: process.execPath,
            prefixArgs: [jsTarget],
            extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
          };
        }
      }
    }
  } else {
    for (const dir of pathEntries) {
      const binCandidate = path.join(dir, 'codex');
      if (fs.existsSync(binCandidate) && fs.statSync(binCandidate).isFile()) {
        const real = fs.realpathSync(binCandidate);
        if (SCRIPT_EXTS.has(path.extname(real).toLowerCase())) {
          return {
            command: process.execPath,
            prefixArgs: [real],
            extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
          };
        }
        return { command: real, prefixArgs: [] };
      }
    }
  }

  throw new Error(
    'ENOENT: Trusted OpenAI Codex CLI executable was not found. Install @openai/codex or set CIEL_CODEX_PATH.',
  );
}

export function spawnCodexProcess(args: string[], options: CodexSpawnOptions = {}): ChildProcess {
  const resolved = resolveTrustedCodexCommand({
    env: options.env,
    explicitPath: options.codexExecutable,
  });

  return spawn(resolved.command, [...resolved.prefixArgs, ...args], {
    cwd: options.cwd,
    env: { ...(options.env ?? process.env), ...(resolved.extraEnv ?? {}) },
    stdio: options.stdio ?? ['pipe', 'pipe', 'pipe'],
    shell: false,
    windowsHide: options.windowsHide ?? true,
  });
}

export async function runCodexCommand(
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    timeoutMs?: number;
    codexExecutable?: string;
  } = {},
): Promise<CodexCommandResult> {
  try {
    const resolved = resolveTrustedCodexCommand({
      env: options.env,
      explicitPath: options.codexExecutable,
    });
    const { stdout, stderr } = await execFileAsync(resolved.command, [...resolved.prefixArgs, ...args], {
      cwd: options.cwd,
      env: { ...(options.env ?? process.env), ...(resolved.extraEnv ?? {}) },
      timeout: options.timeoutMs ?? 8000,
      windowsHide: true,
      shell: false,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (e.stdout ?? '').trim(),
      stderr: (e.stderr ?? e.message ?? 'Command failed').trim(),
    };
  }
}
