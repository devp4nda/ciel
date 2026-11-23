import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import type { StagedChangeAction, StagedFileChange, UndoConflict } from '@mao/shared';
import type { FileBackupRecord } from '../db/store.js';

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.data', '.next', 'coverage', 'build']);
const VALID_ACTIONS = new Set<StagedChangeAction>(['create', 'modify', 'delete']);

export interface ProposedEditInput {
  relativePath: string;
  action?: StagedChangeAction;
  proposedContent: string | null;
  rationale: string;
}

export interface BatchWriteHooks {
  onFileApplied?: (backupId: string, changeId: string) => void;
  writeFile?: (fullPath: string, content: string) => void;
  deleteFile?: (fullPath: string) => void;
}

export class WorkspaceConflictError extends Error {
  public readonly statusCode = 409;

  constructor(
    message: string,
    public readonly conflicts: UndoConflict[],
  ) {
    super(message);
    this.name = 'WorkspaceConflictError';
  }
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256Utf8(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function validateWorkspaceRoot(dirPath: string): { ok: true; resolved: string } | { ok: false; error: string } {
  const trimmed = dirPath.trim();
  if (!trimmed) {
    return { ok: false, error: 'Workspace path is required.' };
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: `Directory does not exist: ${resolved}` };
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    return { ok: false, error: `Path is not a directory: ${resolved}` };
  }
  return { ok: true, resolved: fs.realpathSync(resolved) };
}

export function resolveSafeWorkspacePath(rootDir: string, relativePath: string): string {
  if (!relativePath || typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new Error('Invalid relative file path.');
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error(`Absolute paths are not allowed: ${relativePath}`);
  }
  const trimmedRel = relativePath.trim();
  if (!trimmedRel) {
    throw new Error('Workspace target relative path cannot be empty.');
  }

  const normalizedRel = trimmedRel.replace(/\\/g, '/').replace(/^\/+/, '');
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(realRoot, normalizedRel);

  const relCheck = path.relative(realRoot, candidate);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(`Path traversal blocked outside workspace root: ${relativePath}`);
  }

  // Also verify nearest existing ancestor realpath stays within realRoot (symlink safety)
  let ancestor = candidate;
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  if (fs.existsSync(ancestor)) {
    const realAncestor = fs.realpathSync(ancestor);
    const ancRel = path.relative(realRoot, realAncestor);
    if (ancRel.startsWith('..') || path.isAbsolute(ancRel)) {
      throw new Error(`Symlink escape blocked outside workspace root: ${relativePath}`);
    }
  }

  return candidate;
}

function canonicalRelKey(realRoot: string, fullPath: string): string {
  const rel = path.relative(realRoot, fullPath).replace(/\\/g, '/');
  return process.platform === 'win32' ? rel.toLowerCase() : rel;
}

export function atomicWriteFileSync(fullPath: string, content: string): void {
  const dir = path.dirname(fullPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.ciel-tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`);
  const buf = Buffer.from(content, 'utf8');
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w', 0o666);
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, fullPath);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure on cleanup
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp unlink failure
    }
    throw err;
  }
}

export function listWorkspaceTree(rootDir: string, maxEntries = 80): string[] {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) return [];
  const results: string[] = [];

  const walk = (current: string, depth: number) => {
    if (results.length >= maxEntries || depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= maxEntries) break;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      const rel = path.relative(check.resolved, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        results.push(`${rel}/`);
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        results.push(rel);
      }
    }
  };

  walk(check.resolved, 0);
  return results;
}

export function readWorkspaceFile(
  rootDir: string,
  relativePath: string,
  maxBytes = 64_000,
): { exists: boolean; content: string; truncated: boolean } {
  const fullPath = resolveSafeWorkspacePath(rootDir, relativePath);
  if (!fs.existsSync(fullPath)) {
    return { exists: false, content: '', truncated: false };
  }
  const buf = fs.readFileSync(fullPath);
  const truncated = buf.byteLength > maxBytes;
  return {
    exists: true,
    content: buf.subarray(0, maxBytes).toString('utf8'),
    truncated,
  };
}

export function searchWorkspaceFiles(
  rootDir: string,
  query: string,
  maxMatches = 20,
): Array<{ relativePath: string; line: number; preview: string }> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const files = listWorkspaceTree(rootDir, 120).filter((f) => !f.endsWith('/'));
  const matches: Array<{ relativePath: string; line: number; preview: string }> = [];

  for (const rel of files) {
    if (matches.length >= maxMatches) break;
    try {
      const { exists, content } = readWorkspaceFile(rootDir, rel, 32_000);
      if (!exists) continue;
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(q)) {
          matches.push({ relativePath: rel, line: i + 1, preview: lines[i].trim().slice(0, 140) });
          if (matches.length >= maxMatches) break;
        }
      }
    } catch {
      // Skip binary or unreadable files
    }
  }
  return matches;
}

export function validateProposedEdits(rootDir: string, rawEdits: unknown): ProposedEditInput[] {
  const wsCheck = validateWorkspaceRoot(rootDir);
  if (!wsCheck.ok) {
    throw new Error(wsCheck.error);
  }
  if (!Array.isArray(rawEdits)) {
    throw new Error('Proposed edits must be an array.');
  }

  const seenPaths = new Set<string>();
  const validated: ProposedEditInput[] = [];

  for (const raw of rawEdits) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Malformed proposed edit item.');
    }
    const input = raw as Partial<ProposedEditInput>;
    if (typeof input.relativePath !== 'string' || !input.relativePath.trim()) {
      throw new Error('Proposed edit is missing a valid relativePath.');
    }

    const fullPath = resolveSafeWorkspacePath(wsCheck.resolved, input.relativePath);
    const canonRel = path.relative(wsCheck.resolved, fullPath).replace(/\\/g, '/');
    const dedupeKey = canonicalRelKey(wsCheck.resolved, fullPath);
    if (seenPaths.has(dedupeKey)) {
      throw new Error(`Duplicate proposed edit path: ${canonRel}`);
    }
    seenPaths.add(dedupeKey);

    const exists = fs.existsSync(fullPath);
    if (exists && fs.lstatSync(fullPath).isSymbolicLink()) {
      // Resolve target to ensure it does not escape workspace root
      const targetReal = fs.realpathSync(fullPath);
      const targetRel = path.relative(wsCheck.resolved, targetReal);
      if (targetRel.startsWith('..') || path.isAbsolute(targetRel)) {
        throw new Error(`Symlink target outside workspace root: ${canonRel}`);
      }
    }
    if (exists && fs.statSync(fullPath).isDirectory()) {
      throw new Error(`Proposed edit target is a directory: ${canonRel}`);
    }

    let resolvedAction: StagedChangeAction;
    if (input.action !== undefined) {
      if (!VALID_ACTIONS.has(input.action)) {
        throw new Error(`Invalid proposed edit action "${String(input.action)}" for ${canonRel}`);
      }
      resolvedAction = input.action;
    } else if (input.proposedContent === null) {
      resolvedAction = 'delete';
    } else {
      resolvedAction = exists ? 'modify' : 'create';
    }

    if (resolvedAction === 'create') {
      if (exists) {
        throw new Error(`Cannot stage create for existing file: ${canonRel}`);
      }
      if (typeof input.proposedContent !== 'string') {
        throw new Error(`Create action requires string proposedContent for ${canonRel}`);
      }
    } else if (resolvedAction === 'modify') {
      if (!exists) {
        throw new Error(`Cannot stage modify for missing file: ${canonRel}`);
      }
      if (typeof input.proposedContent !== 'string') {
        throw new Error(`Modify action requires string proposedContent for ${canonRel}`);
      }
    } else if (resolvedAction === 'delete') {
      if (!exists) {
        throw new Error(`Cannot stage delete for missing file: ${canonRel}`);
      }
      if (input.proposedContent !== null && input.proposedContent !== undefined) {
        throw new Error(`Delete action cannot include proposedContent for ${canonRel}`);
      }
    }

    validated.push({
      relativePath: canonRel,
      action: resolvedAction,
      proposedContent: resolvedAction === 'delete' ? null : (input.proposedContent as string),
      rationale:
        typeof input.rationale === 'string' && input.rationale.trim()
          ? input.rationale.trim()
          : 'Staged workspace change',
    });
  }

  return validated;
}

export function createStagedChange(
  rootDir: string,
  missionId: string,
  input: ProposedEditInput,
): StagedFileChange {
  const [validated] = validateProposedEdits(rootDir, [input]);
  const fullPath = resolveSafeWorkspacePath(rootDir, validated.relativePath);
  const exists = fs.existsSync(fullPath);
  const rawBuf = exists ? fs.readFileSync(fullPath) : null;
  const originalContent = rawBuf ? rawBuf.toString('utf8') : null;
  const originalSha256 = rawBuf ? sha256Buffer(rawBuf) : null;

  const beforeText = originalContent ?? '';
  const afterText = validated.action === 'delete' ? '' : (validated.proposedContent ?? '');
  const unifiedDiff = createTwoFilesPatch(
    exists ? `a/${validated.relativePath}` : '/dev/null',
    validated.action === 'delete' ? '/dev/null' : `b/${validated.relativePath}`,
    beforeText,
    afterText,
    '',
    '',
    { context: 3 },
  );

  return {
    id: `chg-${crypto.randomUUID().slice(0, 8)}`,
    missionId,
    relativePath: validated.relativePath,
    action: validated.action!,
    originalExisted: exists,
    originalContent,
    originalSha256,
    proposedContent: validated.action === 'delete' ? null : afterText,
    unifiedDiff,
    rationale: validated.rationale,
    status: 'pending',
  };
}

export function stageProposedEdits(
  rootDir: string,
  missionId: string,
  rawEdits: unknown,
): StagedFileChange[] {
  const validated = validateProposedEdits(rootDir, rawEdits);
  return validated.map((item) => createStagedChange(rootDir, missionId, item));
}

function readLiveFingerprint(fullPath: string): { exists: boolean; content: string | null; sha256: string | null } {
  if (!fs.existsSync(fullPath)) {
    return { exists: false, content: null, sha256: null };
  }
  const buf = fs.readFileSync(fullPath);
  return {
    exists: true,
    content: buf.toString('utf8'),
    sha256: sha256Buffer(buf),
  };
}

export function prepareBatchBackups(
  rootDir: string,
  missionId: string,
  batchId: string,
  changes: StagedFileChange[],
): FileBackupRecord[] {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const seenPaths = new Set<string>();
  const driftConflicts: UndoConflict[] = [];
  const backups: FileBackupRecord[] = [];
  const now = new Date().toISOString();

  for (const chg of changes) {
    const fullPath = resolveSafeWorkspacePath(check.resolved, chg.relativePath);
    const dedupeKey = canonicalRelKey(check.resolved, fullPath);
    if (seenPaths.has(dedupeKey)) {
      throw new Error(`Duplicate staged change in approval batch: ${chg.relativePath}`);
    }
    seenPaths.add(dedupeKey);

    const live = readLiveFingerprint(fullPath);
    const expectedExisted = chg.originalExisted;
    const expectedSha = chg.originalSha256;
    if (live.exists !== expectedExisted || live.sha256 !== expectedSha) {
      driftConflicts.push({
        relativePath: chg.relativePath,
        reason:
          live.exists && !expectedExisted
            ? 'File was created on disk after Ciel staged this diff.'
            : !live.exists && expectedExisted
            ? 'File was deleted on disk after Ciel staged this diff.'
            : 'File was modified on disk after Ciel staged this diff.',
      });
      continue;
    }

    backups.push({
      id: `bak-${crypto.randomUUID().slice(0, 8)}`,
      batchId,
      missionId,
      relativePath: chg.relativePath,
      existed: live.exists,
      originalContent: live.content,
      originalSha256: live.sha256,
      expectedAfterExisted: chg.action !== 'delete',
      expectedAfterSha256: chg.action === 'delete' ? null : sha256Utf8(chg.proposedContent ?? ''),
      applyState: 'pending',
      createdAt: now,
    });
  }

  if (driftConflicts.length > 0) {
    const list = driftConflicts.map((c) => `${c.relativePath} (${c.reason})`).join('; ');
    throw new WorkspaceConflictError(
      `Pre-apply check blocked writes because workspace files changed since review: ${list}`,
      driftConflicts,
    );
  }

  return backups;
}

export function executeBatchWrites(
  rootDir: string,
  changes: StagedFileChange[],
  backups: FileBackupRecord[],
  hooks: BatchWriteHooks = {},
): string[] {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) {
    throw new Error(check.error);
  }
  const writeFn = hooks.writeFile ?? atomicWriteFileSync;
  const deleteFn = hooks.deleteFile ?? ((p: string) => {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  });

  const appliedIds: string[] = [];
  for (let i = 0; i < changes.length; i++) {
    const chg = changes[i];
    const backup = backups[i];
    const fullPath = resolveSafeWorkspacePath(check.resolved, chg.relativePath);
    if (chg.action === 'delete') {
      deleteFn(fullPath);
    } else {
      writeFn(fullPath, chg.proposedContent ?? '');
    }
    if (backup) {
      backup.applyState = 'applied';
      hooks.onFileApplied?.(backup.id, chg.id);
    }
    appliedIds.push(chg.id);
  }
  return appliedIds;
}

export function applyApprovedChanges(
  rootDir: string,
  missionId: string,
  changes: StagedFileChange[],
  hooks: BatchWriteHooks = {},
): { batchId: string; appliedIds: string[]; backups: FileBackupRecord[] } {
  const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
  const backups = prepareBatchBackups(rootDir, missionId, batchId, changes);
  const appliedIds = executeBatchWrites(rootDir, changes, backups, hooks);
  return { batchId, appliedIds, backups };
}

export function undoAppliedBackupsDetailed(
  rootDir: string,
  backups: FileBackupRecord[],
): { restoredPaths: string[]; revertedBackupIds: string[] } {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const conflicts: UndoConflict[] = [];
  const plan: Array<{ backup: FileBackupRecord; fullPath: string }> = [];

  for (const b of backups) {
    if (b.applyState === 'reverted') continue;
    const fullPath = resolveSafeWorkspacePath(check.resolved, b.relativePath);
    const live = readLiveFingerprint(fullPath);

    if (b.applyState === 'pending') {
      // Recovering from a crashed or partial batch before this entry finished SQLite mark
      if (live.exists === b.existed && live.sha256 === b.originalSha256) {
        continue;
      }
      if (live.exists === b.expectedAfterExisted && live.sha256 === b.expectedAfterSha256) {
        plan.push({ backup: b, fullPath });
        continue;
      }
      conflicts.push({
        relativePath: b.relativePath,
        reason: 'File changed outside Ciel during partial batch recovery.',
      });
      continue;
    }

    if (live.exists !== b.expectedAfterExisted || live.sha256 !== b.expectedAfterSha256) {
      conflicts.push({
        relativePath: b.relativePath,
        reason:
          !live.exists && b.expectedAfterExisted
            ? 'File was deleted or moved after Ciel wrote it.'
            : 'File was edited after Ciel wrote it; preserving newer changes.',
      });
      continue;
    }

    plan.push({ backup: b, fullPath });
  }

  if (conflicts.length > 0) {
    const names = conflicts.map((c) => c.relativePath).join(', ');
    throw new WorkspaceConflictError(
      `Undo aborted to preserve newer user edits on: ${names}.`,
      conflicts,
    );
  }

  const restoredPaths: string[] = [];
  const revertedBackupIds: string[] = [];
  for (const { backup, fullPath } of plan) {
    if (backup.existed) {
      atomicWriteFileSync(fullPath, backup.originalContent ?? '');
    } else if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    restoredPaths.push(backup.relativePath);
    revertedBackupIds.push(backup.id);
  }

  return { restoredPaths, revertedBackupIds };
}

export function undoAppliedBackups(rootDir: string, backups: FileBackupRecord[]): string[] {
  return undoAppliedBackupsDetailed(rootDir, backups).restoredPaths;
}
