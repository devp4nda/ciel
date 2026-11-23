import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import type { StagedChangeAction, StagedFileChange } from '@mao/shared';
import type { FileBackupRecord } from '../db/store.js';

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.data', '.next', 'coverage', 'build']);

export interface ProposedEditInput {
  relativePath: string;
  action?: StagedChangeAction;
  proposedContent: string | null;
  rationale: string;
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
  if (!relativePath || relativePath.includes('\0')) {
    throw new Error('Invalid relative file path.');
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error(`Absolute paths are not allowed: ${relativePath}`);
  }
  const normalizedRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(realRoot, normalizedRel);

  const relCheck = path.relative(realRoot, candidate);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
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

export function createStagedChange(
  rootDir: string,
  missionId: string,
  input: ProposedEditInput,
): StagedFileChange {
  const cleanRel = input.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const fullPath = resolveSafeWorkspacePath(rootDir, cleanRel);
  const exists = fs.existsSync(fullPath);
  const originalContent = exists ? fs.readFileSync(fullPath, 'utf8') : null;

  let action: StagedChangeAction;
  if (input.action) {
    action = input.action;
  } else if (input.proposedContent === null) {
    action = 'delete';
  } else {
    action = exists ? 'modify' : 'create';
  }

  const beforeText = originalContent ?? '';
  const afterText = action === 'delete' ? '' : (input.proposedContent ?? '');
  const unifiedDiff = createTwoFilesPatch(
    exists ? `a/${cleanRel}` : '/dev/null',
    action === 'delete' ? '/dev/null' : `b/${cleanRel}`,
    beforeText,
    afterText,
    '',
    '',
    { context: 3 },
  );

  return {
    id: `chg-${crypto.randomUUID().slice(0, 8)}`,
    missionId,
    relativePath: cleanRel,
    action,
    originalContent,
    proposedContent: action === 'delete' ? null : afterText,
    unifiedDiff,
    rationale: input.rationale,
    status: 'pending',
  };
}

export function applyApprovedChanges(
  rootDir: string,
  missionId: string,
  changes: StagedFileChange[],
): { appliedIds: string[]; backups: FileBackupRecord[] } {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const appliedIds: string[] = [];
  const backups: FileBackupRecord[] = [];
  const now = new Date().toISOString();

  for (const chg of changes) {
    const fullPath = resolveSafeWorkspacePath(check.resolved, chg.relativePath);
    const existed = fs.existsSync(fullPath);
    const priorContent = existed ? fs.readFileSync(fullPath, 'utf8') : null;

    backups.push({
      id: `bak-${crypto.randomUUID().slice(0, 8)}`,
      missionId,
      relativePath: chg.relativePath,
      existed,
      originalContent: priorContent,
      createdAt: now,
    });

    if (chg.action === 'delete') {
      if (existed) fs.unlinkSync(fullPath);
    } else {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, chg.proposedContent ?? '', 'utf8');
    }
    appliedIds.push(chg.id);
  }

  return { appliedIds, backups };
}

export function undoAppliedBackups(rootDir: string, backups: FileBackupRecord[]): string[] {
  const check = validateWorkspaceRoot(rootDir);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const restoredPaths: string[] = [];
  for (const b of backups) {
    const fullPath = resolveSafeWorkspacePath(check.resolved, b.relativePath);
    if (b.existed) {
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, b.originalContent ?? '', 'utf8');
    } else if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    restoredPaths.push(b.relativePath);
  }
  return restoredPaths;
}
