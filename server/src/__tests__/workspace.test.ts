import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfficeStore } from '../db/store.js';
import {
  applyApprovedChanges,
  atomicWriteFileSync,
  createStagedChange,
  executeBatchWrites,
  listWorkspaceTree,
  prepareBatchBackups,
  readWorkspaceFile,
  resolveSafeWorkspacePath,
  stageProposedEdits,
  undoAppliedBackups,
  undoAppliedBackupsDetailed,
  validateProposedEdits,
  validateWorkspaceRoot,
  WorkspaceConflictError,
} from '../tools/workspace.js';

describe('workspace tools, staged validation, atomic batches & conflict-safe undo', () => {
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

  it('validates proposed edits before staging (rejects invalid actions, duplicates, and inconsistent states)', () => {
    expect(() =>
      validateProposedEdits(tmpDir, [
        { relativePath: 'existing.txt', action: 'chmod', proposedContent: 'x', rationale: 'bad action' },
      ]),
    ).toThrow(/Invalid proposed edit action/i);

    expect(() =>
      validateProposedEdits(tmpDir, [
        { relativePath: 'src/a.ts', action: 'create', proposedContent: '1', rationale: 'first' },
        {
          relativePath: process.platform === 'win32' ? 'src\\A.ts' : 'src/a.ts',
          action: 'create',
          proposedContent: '2',
          rationale: 'dup',
        },
      ]),
    ).toThrow(/Duplicate proposed edit path/i);

    expect(() =>
      validateProposedEdits(tmpDir, [
        { relativePath: 'existing.txt', action: 'create', proposedContent: 'x', rationale: 'exists' },
      ]),
    ).toThrow(/Cannot stage create for existing file/i);

    expect(() =>
      validateProposedEdits(tmpDir, [
        { relativePath: 'missing.txt', action: 'modify', proposedContent: 'x', rationale: 'missing' },
      ]),
    ).toThrow(/Cannot stage modify for missing file/i);

    expect(() =>
      validateProposedEdits(tmpDir, [
        { relativePath: '../outside.ts', action: 'create', proposedContent: 'x', rationale: 'escape' },
      ]),
    ).toThrow(/traversal blocked/i);
  });

  it('stages diffs without touching disk, writes atomically, and restores cleanly on undo', () => {
    const createEdit = createStagedChange(tmpDir, 'mis-1', {
      relativePath: 'nested/new-file.ts',
      action: 'create',
      proposedContent: 'export const ok = true;\n',
      rationale: 'Add helper',
    });
    const modifyEdit = createStagedChange(tmpDir, 'mis-1', {
      relativePath: 'existing.txt',
      action: 'modify',
      proposedContent: 'line 1\nline 2 updated\n',
      rationale: 'Update line 2',
    });

    // Stage 4 staging wrote ZERO bytes to disk and captured SHA-256 baseline
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(false);
    expect(createEdit.originalExisted).toBe(false);
    expect(createEdit.originalSha256).toBeNull();
    expect(modifyEdit.originalExisted).toBe(true);
    expect(typeof modifyEdit.originalSha256).toBe('string');
    expect(modifyEdit.unifiedDiff).toContain('+line 2 updated');

    const { appliedIds, backups } = applyApprovedChanges(tmpDir, 'mis-1', [createEdit, modifyEdit]);
    expect(appliedIds).toHaveLength(2);
    expect(backups).toHaveLength(2);
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(true);
    expect(readWorkspaceFile(tmpDir, 'existing.txt').content).toBe('line 1\nline 2 updated\n');
    expect(listWorkspaceTree(tmpDir)).toContain('nested/new-file.ts');

    const restored = undoAppliedBackups(tmpDir, backups);
    expect(restored).toEqual(['nested/new-file.ts', 'existing.txt']);
    expect(fs.existsSync(path.join(tmpDir, 'nested/new-file.ts'))).toBe(false);
    expect(readWorkspaceFile(tmpDir, 'existing.txt').content).toBe('line 1\nline 2\n');
  });

  it('rejects apply if a file changed between review and write, and preserves newer edits on Undo conflict', () => {
    const staged = stageProposedEdits(tmpDir, 'mis-drift', [
      {
        relativePath: 'existing.txt',
        action: 'modify',
        proposedContent: 'line 1\nline 2 ciel\n',
        rationale: 'Update existing',
      },
    ]);

    // External edit happens while user was reviewing
    fs.writeFileSync(path.join(tmpDir, 'existing.txt'), 'user modified externally\n', 'utf8');
    expect(() => prepareBatchBackups(tmpDir, 'mis-drift', 'batch-1', staged)).toThrow(WorkspaceConflictError);

    // Stage cleanly against current disk, apply, then user makes another edit afterwards -> Undo must preserve newer edit
    const freshStaged = stageProposedEdits(tmpDir, 'mis-undo-conflict', [
      {
        relativePath: 'existing.txt',
        action: 'modify',
        proposedContent: 'ciel applied version\n',
        rationale: 'Update cleanly',
      },
      {
        relativePath: 'extra.txt',
        action: 'create',
        proposedContent: 'brand new\n',
        rationale: 'Extra file',
      },
    ]);
    const { backups } = applyApprovedChanges(tmpDir, 'mis-undo-conflict', freshStaged);

    // User edits existing.txt after Ciel wrote it
    fs.writeFileSync(path.join(tmpDir, 'existing.txt'), 'newer user work\n', 'utf8');
    expect(() => undoAppliedBackupsDetailed(tmpDir, backups)).toThrow(WorkspaceConflictError);
    // Neither file was clobbered when Undo aborted
    expect(fs.readFileSync(path.join(tmpDir, 'existing.txt'), 'utf8')).toBe('newer user work\n');
    expect(fs.existsSync(path.join(tmpDir, 'extra.txt'))).toBe(true);
  });

  it('recovers durably across app restart when a batch fails right after writing the first file', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-crash-db-'));
    const dbPath = path.join(dataDir, 'office.db');
    const store1 = new OfficeStore({ dbPath, dataDir });

    try {
      const staged = stageProposedEdits(tmpDir, 'mis-partial', [
        {
          relativePath: 'existing.txt',
          action: 'modify',
          proposedContent: 'first file written\n',
          rationale: 'First file',
        },
        {
          relativePath: 'second.txt',
          action: 'create',
          proposedContent: 'second file\n',
          rationale: 'Second file',
        },
      ]);

      store1.saveMission({
        id: 'mis-partial',
        title: 'Partial crash recovery',
        prompt: 'Update two files',
        workspacePath: tmpDir,
        runtimeMode: 'codex',
        workflowMode: 'full',
        resolvedMode: 'full',
        triageReason: 'Test',
        webSearchEnabled: false,
        status: 'waiting_approval',
        currentStage: 'approval',
        activeAccountId: 'plus-1',
        limitNotice: null,
        revisionCount: 0,
        stages: [],
        subagents: [],
        stagedChanges: [],
        hasUndoBackup: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      store1.replaceStagedChanges('mis-partial', staged);

      const backups = prepareBatchBackups(tmpDir, 'mis-partial', 'batch-crash', staged);
      store1.beginWriteBatch(
        {
          id: 'batch-crash',
          missionId: 'mis-partial',
          status: 'in_progress',
          error: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        backups,
      );

      let writeCount = 0;
      expect(() =>
        executeBatchWrites(tmpDir, staged, backups, {
          writeFile: (fullPath, content) => {
            writeCount += 1;
            if (writeCount === 2) {
              throw new Error('Simulated disk error after first file');
            }
            atomicWriteFileSync(fullPath, content);
          },
          onFileApplied: (backupId, changeId) => {
            store1.markBackupAndChangeApplied(backupId, changeId);
          },
        }),
      ).toThrow(/Simulated disk error/);

      store1.finishWriteBatch('batch-crash', 'partial_failure', 'Simulated disk error after first file');
    } finally {
      store1.close();
    }

    // Reopen a brand new OfficeStore (simulating app restart) and recover from persisted batch
    const store2 = new OfficeStore({ dbPath, dataDir });
    try {
      const recovered = store2.getLatestRecoverableBatch('mis-partial');
      expect(recovered).not.toBeNull();
      expect(recovered!.batch.status).toBe('partial_failure');
      expect(recovered!.backups[0].applyState).toBe('applied');
      expect(recovered!.backups[1].applyState).toBe('pending');
      expect(fs.readFileSync(path.join(tmpDir, 'existing.txt'), 'utf8')).toBe('first file written\n');
      expect(fs.existsSync(path.join(tmpDir, 'second.txt'))).toBe(false);

      const { restoredPaths, revertedBackupIds } = undoAppliedBackupsDetailed(tmpDir, recovered!.backups);
      expect(restoredPaths).toEqual(['existing.txt']);
      store2.markBatchReverted(recovered!.batch.id, revertedBackupIds);
      expect(fs.readFileSync(path.join(tmpDir, 'existing.txt'), 'utf8')).toBe('line 1\nline 2\n');
      expect(store2.getLatestRecoverableBatch('mis-partial')).toBeNull();
    } finally {
      store2.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
