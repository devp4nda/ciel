import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyApprovedChanges,
  createStagedChange,
  listWorkspaceTree,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  undoAppliedBackups,
  validateWorkspaceRoot,
} from '../tools/workspace.js';

describe('workspace tools & staged diff engine', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mao-ws-'));
    fs.writeFileSync(path.join(tmpDir, 'existing.txt'), 'line 1\nline 2\n', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates existing directories and rejects non-existent paths', () => {
    const okRes = validateWorkspaceRoot(tmpDir);
    expect(okRes.ok).toBe(true);

    const badRes = validateWorkspaceRoot(path.join(tmpDir, 'does-not-exist'));
    expect(badRes.ok).toBe(false);
  });

  it('blocks path traversal and absolute paths outside workspace root', () => {
    expect(() => resolveSafeWorkspacePath(tmpDir, '../escape.txt')).toThrow(/traversal blocked/i);
    expect(() => resolveSafeWorkspacePath(tmpDir, path.resolve(tmpDir, 'existing.txt'))).toThrow(
      /Absolute paths are not allowed/i,
    );
  });

  it('stages diffs without touching disk, applies only approved edits, and restores cleanly on undo', () => {
    const createEdit = createStagedChange(tmpDir, 'mis-1', {
      relativePath: 'nested/new-file.ts',
      proposedContent: 'export const ok = true;\n',
      rationale: 'Add helper',
    });
    const modifyEdit = createStagedChange(tmpDir, 'mis-1', {
      relativePath: 'existing.txt',
      proposedContent: 'line 1\nline 2 updated\n',
      rationale: 'Update line 2',
    });

    // Verify Stage 4 staging wrote ZERO bytes to disk
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(false);
    expect(readWorkspaceFile(tmpDir, 'existing.txt').content).toBe('line 1\nline 2\n');
    expect(createEdit.action).toBe('create');
    expect(modifyEdit.action).toBe('modify');
    expect(modifyEdit.unifiedDiff).toContain('+line 2 updated');

    // Stage 5 Approved Apply
    const { appliedIds, backups } = applyApprovedChanges(tmpDir, 'mis-1', [createEdit, modifyEdit]);
    expect(appliedIds).toHaveLength(2);
    expect(backups).toHaveLength(2);
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(true);
    expect(readWorkspaceFile(tmpDir, 'existing.txt').content).toBe('line 1\nline 2 updated\n');
    expect(listWorkspaceTree(tmpDir)).toContain('nested/new-file.ts');

    // Undo restores exact prior state and deletes newly created file
    const restored = undoAppliedBackups(tmpDir, backups);
    expect(restored).toEqual(['nested/new-file.ts', 'existing.txt']);
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(false);
    expect(readWorkspaceFile(tmpDir, 'existing.txt').content).toBe('line 1\nline 2\n');
  });
});
