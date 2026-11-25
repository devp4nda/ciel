import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AccountProfile,
  FeedEntry,
  Mission,
  PipelineStageKey,
  PodColorSlot,
  ProfileAuthStatus,
  Project,
  ProjectContextPack,
  ProjectMessage,
  ProjectMessageRole,
  ProjectMessageStatus,
  StageRun,
  StagedChangeStatus,
  StagedFileChange,
  SubagentInstance,
} from '@mao/shared';

export interface FileBackupRecord {
  id: string;
  batchId: string;
  missionId: string;
  relativePath: string;
  existed: boolean;
  originalContent: string | null;
  originalSha256: string | null;
  expectedAfterExisted: boolean;
  expectedAfterSha256: string | null;
  applyState: 'pending' | 'applied' | 'reverted';
  createdAt: string;
}

export interface WriteBatchRecord {
  id: string;
  missionId: string;
  status: 'in_progress' | 'applied' | 'partial_failure' | 'reverted';
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const COLOR_SLOTS: PodColorSlot[] = ['blue', 'emerald', 'amber'];

export class OfficeStore {
  private db: DatabaseSync;
  public readonly dataDir: string;

  constructor(options: { dbPath: string; dataDir: string }) {
    this.dataDir = options.dataDir;
    if (options.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });
    }
    fs.mkdirSync(path.join(this.dataDir, 'profiles'), { recursive: true });
    this.db = new DatabaseSync(options.dbPath);
    this.initSchema();
    this.runMigrations();
    this.seedDefaultProfiles();
    this.ensureSingleActiveProfile();
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        slot_index INTEGER NOT NULL,
        label TEXT NOT NULL,
        department TEXT NOT NULL,
        assigned_stages_json TEXT NOT NULL,
        codex_home_dir TEXT NOT NULL,
        auth_status TEXT NOT NULL,
        account_hint TEXT,
        model TEXT NOT NULL,
        color_slot TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 0,
        usage_window_percent_left INTEGER NOT NULL DEFAULT 100,
        cooldown_until TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS missions (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        runtime_mode TEXT NOT NULL,
        workflow_mode TEXT NOT NULL DEFAULT 'full',
        resolved_mode TEXT NOT NULL DEFAULT 'full',
        triage_reason TEXT,
        web_search_enabled INTEGER NOT NULL,
        status TEXT NOT NULL,
        current_stage TEXT NOT NULL,
        active_account_id TEXT,
        limit_notice TEXT,
        revision_count INTEGER NOT NULL DEFAULT 0,
        stages_json TEXT NOT NULL,
        subagents_json TEXT NOT NULL,
        has_undo_backup INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS staged_changes (
        id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        action TEXT NOT NULL,
        original_existed INTEGER NOT NULL DEFAULT 0,
        original_content TEXT,
        original_sha256 TEXT,
        proposed_content TEXT,
        unified_diff TEXT NOT NULL,
        rationale TEXT NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS write_batches (
        id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_backups (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL DEFAULT '',
        mission_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        existed INTEGER NOT NULL,
        original_content TEXT,
        original_sha256 TEXT,
        expected_after_existed INTEGER NOT NULL DEFAULT 1,
        expected_after_sha256 TEXT,
        apply_state TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS feed_entries (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        tag TEXT NOT NULL,
        message TEXT NOT NULL,
        node_id TEXT NOT NULL,
        level TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        decisions_json TEXT NOT NULL DEFAULT '[]',
        active_goals_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_messages (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        profile_id TEXT,
        profile_label TEXT,
        mission_id TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );
    `);
  }

  private hasColumn(table: string, colName: string): boolean {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return cols.some((c) => c.name === colName);
  }

  private runMigrations(): void {
    if (!this.hasColumn('profiles', 'is_active')) {
      this.db.exec('ALTER TABLE profiles ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0');
    }
    if (!this.hasColumn('missions', 'project_id')) {
      this.db.exec('ALTER TABLE missions ADD COLUMN project_id TEXT');
    }
    if (!this.hasColumn('missions', 'active_account_id')) {
      this.db.exec('ALTER TABLE missions ADD COLUMN active_account_id TEXT');
    }
    if (!this.hasColumn('missions', 'limit_notice')) {
      this.db.exec('ALTER TABLE missions ADD COLUMN limit_notice TEXT');
    }
    if (!this.hasColumn('missions', 'workflow_mode')) {
      this.db.exec("ALTER TABLE missions ADD COLUMN workflow_mode TEXT NOT NULL DEFAULT 'full'");
    }
    if (!this.hasColumn('missions', 'resolved_mode')) {
      this.db.exec("ALTER TABLE missions ADD COLUMN resolved_mode TEXT NOT NULL DEFAULT 'full'");
    }
    if (!this.hasColumn('missions', 'triage_reason')) {
      this.db.exec('ALTER TABLE missions ADD COLUMN triage_reason TEXT');
    }
    if (!this.hasColumn('staged_changes', 'original_existed')) {
      this.db.exec('ALTER TABLE staged_changes ADD COLUMN original_existed INTEGER NOT NULL DEFAULT 0');
    }
    if (!this.hasColumn('staged_changes', 'original_sha256')) {
      this.db.exec('ALTER TABLE staged_changes ADD COLUMN original_sha256 TEXT');
    }
    if (!this.hasColumn('file_backups', 'batch_id')) {
      this.db.exec("ALTER TABLE file_backups ADD COLUMN batch_id TEXT NOT NULL DEFAULT ''");
    }
    if (!this.hasColumn('file_backups', 'original_sha256')) {
      this.db.exec('ALTER TABLE file_backups ADD COLUMN original_sha256 TEXT');
    }
    if (!this.hasColumn('file_backups', 'expected_after_existed')) {
      this.db.exec('ALTER TABLE file_backups ADD COLUMN expected_after_existed INTEGER NOT NULL DEFAULT 1');
    }
    if (!this.hasColumn('file_backups', 'expected_after_sha256')) {
      this.db.exec('ALTER TABLE file_backups ADD COLUMN expected_after_sha256 TEXT');
    }
    if (!this.hasColumn('file_backups', 'apply_state')) {
      this.db.exec("ALTER TABLE file_backups ADD COLUMN apply_state TEXT NOT NULL DEFAULT 'pending'");
    }
  }

  private seedDefaultProfiles(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) as count FROM profiles').get() as { count: number };
    if (countRow.count > 0) return;

    const now = new Date().toISOString();
    const defaults: Array<{
      id: string;
      slotIndex: number;
      label: string;
      department: string;
      model: string;
      colorSlot: PodColorSlot;
      isActive: boolean;
    }> = [
      {
        id: 'plus-1',
        slotIndex: 0,
        label: 'ChatGPT Plus #1',
        department: 'Primary Account',
        model: 'gpt-5.4',
        colorSlot: 'blue',
        isActive: true,
      },
      {
        id: 'plus-2',
        slotIndex: 1,
        label: 'ChatGPT Plus #2',
        department: 'Standby Backup',
        model: 'gpt-5.4',
        colorSlot: 'emerald',
        isActive: false,
      },
      {
        id: 'plus-3',
        slotIndex: 2,
        label: 'ChatGPT Plus #3',
        department: 'Standby Backup',
        model: 'gpt-5.4',
        colorSlot: 'amber',
        isActive: false,
      },
    ];

    const stmt = this.db.prepare(`
      INSERT INTO profiles (
        id, slot_index, label, department, assigned_stages_json, codex_home_dir,
        auth_status, account_hint, model, color_slot, is_active, usage_window_percent_left,
        cooldown_until, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const d of defaults) {
      const codexHome = path.join(this.dataDir, 'profiles', d.id);
      fs.mkdirSync(codexHome, { recursive: true });
      stmt.run(
        d.id,
        d.slotIndex,
        d.label,
        d.department,
        JSON.stringify(['reasoning', 'research', 'planning', 'code_draft']),
        codexHome,
        'unauthenticated',
        null,
        d.model,
        d.colorSlot,
        d.isActive ? 1 : 0,
        100,
        null,
        null,
        now,
        now,
      );
    }
  }

  private ensureSingleActiveProfile(): void {
    const profiles = this.listProfiles();
    if (profiles.length === 0) return;
    const active = profiles.filter((p) => p.isActive);
    if (active.length === 1) return;
    const preferred = profiles.find((p) => p.authStatus === 'authenticated') ?? profiles[0];
    this.setActiveProfile(preferred.id);
  }

  private rowToProfile(row: Record<string, unknown>): AccountProfile {
    return {
      id: String(row.id),
      slotIndex: Number(row.slot_index),
      label: String(row.label),
      department: String(row.department),
      assignedStages: JSON.parse(String(row.assigned_stages_json)) as PipelineStageKey[],
      codexHomeDir: String(row.codex_home_dir),
      authStatus: String(row.auth_status) as ProfileAuthStatus,
      accountHint: row.account_hint == null ? null : String(row.account_hint),
      model: String(row.model),
      colorSlot: String(row.color_slot) as PodColorSlot,
      isActive: Number(row.is_active) === 1,
      usageWindowPercentLeft: Number(row.usage_window_percent_left),
      cooldownUntil: row.cooldown_until == null ? null : String(row.cooldown_until),
      lastError: row.last_error == null ? null : String(row.last_error),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listProfiles(): AccountProfile[] {
    const rows = this.db.prepare('SELECT * FROM profiles ORDER BY slot_index ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.rowToProfile(r));
  }

  getProfile(id: string): AccountProfile | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToProfile(row) : null;
  }

  getActiveProfile(): AccountProfile | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE is_active = 1 LIMIT 1').get() as
      | Record<string, unknown>
      | undefined;
    if (row) return this.rowToProfile(row);
    const list = this.listProfiles();
    return list[0] ?? null;
  }

  setActiveProfile(id: string): AccountProfile {
    const target = this.getProfile(id);
    if (!target) throw new Error(`Account profile not found: ${id}`);
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE profiles SET is_active = 0').run();
      this.db.prepare('UPDATE profiles SET is_active = 1, updated_at = ? WHERE id = ?').run(now, id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getProfile(id)!;
  }

  createProfile(input: {
    id: string;
    label: string;
    department: string;
    slotIndex?: number;
    assignedStages?: PipelineStageKey[];
    model?: string;
  }): AccountProfile {
    const existing = this.listProfiles();
    const usedSlots = new Set(existing.map((p) => p.slotIndex));
    let slotIndex = input.slotIndex ?? 0;
    if (input.slotIndex === undefined) {
      while (usedSlots.has(slotIndex) && slotIndex < 3) slotIndex++;
    }
    const codexHome = path.join(this.dataDir, 'profiles', input.id);
    fs.mkdirSync(codexHome, { recursive: true });
    const now = new Date().toISOString();
    const colorSlot = COLOR_SLOTS[slotIndex % COLOR_SLOTS.length];
    const shouldActivate = existing.length === 0;

    this.db
      .prepare(`
        INSERT INTO profiles (
          id, slot_index, label, department, assigned_stages_json, codex_home_dir,
          auth_status, account_hint, model, color_slot, is_active, usage_window_percent_left,
          cooldown_until, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.id,
        slotIndex,
        input.label,
        input.department,
        JSON.stringify(input.assignedStages ?? ['reasoning', 'research', 'planning', 'code_draft']),
        codexHome,
        'unauthenticated',
        null,
        input.model ?? 'gpt-5.4',
        colorSlot,
        shouldActivate ? 1 : 0,
        100,
        null,
        null,
        now,
        now,
      );

    return this.getProfile(input.id)!;
  }

  updateProfile(
    id: string,
    patch: Partial<
      Pick<
        AccountProfile,
        | 'label'
        | 'department'
        | 'assignedStages'
        | 'authStatus'
        | 'accountHint'
        | 'model'
        | 'usageWindowPercentLeft'
        | 'cooldownUntil'
        | 'lastError'
      >
    >,
  ): AccountProfile | null {
    const current = this.getProfile(id);
    if (!current) return null;
    const now = new Date().toISOString();

    this.db
      .prepare(`
        UPDATE profiles SET
          label = ?,
          department = ?,
          assigned_stages_json = ?,
          auth_status = ?,
          account_hint = ?,
          model = ?,
          usage_window_percent_left = ?,
          cooldown_until = ?,
          last_error = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        patch.label ?? current.label,
        patch.department ?? current.department,
        JSON.stringify(patch.assignedStages ?? current.assignedStages),
        patch.authStatus ?? current.authStatus,
        patch.accountHint === undefined ? current.accountHint : patch.accountHint,
        patch.model ?? current.model,
        patch.usageWindowPercentLeft ?? current.usageWindowPercentLeft,
        patch.cooldownUntil === undefined ? current.cooldownUntil : patch.cooldownUntil,
        patch.lastError === undefined ? current.lastError : patch.lastError,
        now,
        id,
      );

    return this.getProfile(id);
  }

  deleteProfile(id: string): boolean {
    const res = this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    this.ensureSingleActiveProfile();
    return Number(res.changes) > 0;
  }

  saveMission(mission: Mission): void {
    this.db
      .prepare(`
        INSERT INTO missions (
          id, project_id, title, prompt, workspace_path, runtime_mode,
          workflow_mode, resolved_mode, triage_reason, web_search_enabled,
          status, current_stage, active_account_id, limit_notice, revision_count,
          stages_json, subagents_json, has_undo_backup, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          title = excluded.title,
          workflow_mode = excluded.workflow_mode,
          resolved_mode = excluded.resolved_mode,
          triage_reason = excluded.triage_reason,
          status = excluded.status,
          current_stage = excluded.current_stage,
          active_account_id = excluded.active_account_id,
          limit_notice = excluded.limit_notice,
          revision_count = excluded.revision_count,
          stages_json = excluded.stages_json,
          subagents_json = excluded.subagents_json,
          has_undo_backup = excluded.has_undo_backup,
          updated_at = excluded.updated_at
      `)
      .run(
        mission.id,
        mission.projectId ?? null,
        mission.title,
        mission.prompt,
        mission.workspacePath,
        mission.runtimeMode,
        mission.workflowMode,
        mission.resolvedMode,
        mission.triageReason,
        mission.webSearchEnabled ? 1 : 0,
        mission.status,
        mission.currentStage,
        mission.activeAccountId,
        mission.limitNotice,
        mission.revisionCount,
        JSON.stringify(mission.stages),
        JSON.stringify(mission.subagents),
        mission.hasUndoBackup ? 1 : 0,
        mission.createdAt,
        mission.updatedAt,
      );
  }

  replaceStagedChanges(missionId: string, changes: StagedFileChange[]): void {
    this.db.prepare('DELETE FROM staged_changes WHERE mission_id = ?').run(missionId);
    const stmt = this.db.prepare(`
      INSERT INTO staged_changes (
        id, mission_id, relative_path, action, original_existed, original_content,
        original_sha256, proposed_content, unified_diff, rationale, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of changes) {
      stmt.run(
        c.id,
        missionId,
        c.relativePath,
        c.action,
        c.originalExisted ? 1 : 0,
        c.originalContent,
        c.originalSha256,
        c.proposedContent,
        c.unifiedDiff,
        c.rationale,
        c.status,
      );
    }
  }

  updateStagedChangeStatus(changeId: string, status: StagedChangeStatus): void {
    this.db.prepare('UPDATE staged_changes SET status = ? WHERE id = ?').run(status, changeId);
  }

  listStagedChanges(missionId: string): StagedFileChange[] {
    const rows = this.db
      .prepare('SELECT * FROM staged_changes WHERE mission_id = ? ORDER BY rowid ASC')
      .all(missionId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      missionId: String(r.mission_id),
      relativePath: String(r.relative_path),
      action: String(r.action) as StagedFileChange['action'],
      originalExisted: Number(r.original_existed ?? (r.original_content == null ? 0 : 1)) === 1,
      originalContent: r.original_content == null ? null : String(r.original_content),
      originalSha256: r.original_sha256 == null ? null : String(r.original_sha256),
      proposedContent: r.proposed_content == null ? null : String(r.proposed_content),
      unifiedDiff: String(r.unified_diff),
      rationale: String(r.rationale),
      status: String(r.status) as StagedChangeStatus,
    }));
  }

  beginWriteBatch(batch: WriteBatchRecord, backups: FileBackupRecord[]): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(`
          INSERT INTO write_batches (id, mission_id, status, error, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(batch.id, batch.missionId, batch.status, batch.error, batch.createdAt, batch.updatedAt);

      const stmt = this.db.prepare(`
        INSERT INTO file_backups (
          id, batch_id, mission_id, relative_path, existed, original_content,
          original_sha256, expected_after_existed, expected_after_sha256, apply_state, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const b of backups) {
        stmt.run(
          b.id,
          batch.id,
          b.missionId,
          b.relativePath,
          b.existed ? 1 : 0,
          b.originalContent,
          b.originalSha256,
          b.expectedAfterExisted ? 1 : 0,
          b.expectedAfterSha256,
          b.applyState,
          b.createdAt,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  markBackupAndChangeApplied(backupId: string, changeId: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("UPDATE file_backups SET apply_state = 'applied' WHERE id = ?").run(backupId);
      this.db.prepare("UPDATE staged_changes SET status = 'applied' WHERE id = ?").run(changeId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  finishWriteBatch(batchId: string, status: WriteBatchRecord['status'], error: string | null = null): void {
    this.db
      .prepare('UPDATE write_batches SET status = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(status, error, new Date().toISOString(), batchId);
  }

  private rowToBackup(r: Record<string, unknown>): FileBackupRecord {
    return {
      id: String(r.id),
      batchId: String(r.batch_id ?? ''),
      missionId: String(r.mission_id),
      relativePath: String(r.relative_path),
      existed: Number(r.existed) === 1,
      originalContent: r.original_content == null ? null : String(r.original_content),
      originalSha256: r.original_sha256 == null ? null : String(r.original_sha256),
      expectedAfterExisted: Number(r.expected_after_existed ?? 1) === 1,
      expectedAfterSha256: r.expected_after_sha256 == null ? null : String(r.expected_after_sha256),
      applyState: String(r.apply_state ?? 'applied') as FileBackupRecord['applyState'],
      createdAt: String(r.created_at),
    };
  }

  getLatestRecoverableBatch(
    missionId: string,
  ): { batch: WriteBatchRecord; backups: FileBackupRecord[] } | null {
    const row = this.db
      .prepare(
        "SELECT * FROM write_batches WHERE mission_id = ? AND status IN ('in_progress', 'applied', 'partial_failure') ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(missionId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const batch: WriteBatchRecord = {
      id: String(row.id),
      missionId: String(row.mission_id),
      status: String(row.status) as WriteBatchRecord['status'],
      error: row.error == null ? null : String(row.error),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    const backupRows = this.db
      .prepare('SELECT * FROM file_backups WHERE batch_id = ? ORDER BY rowid ASC')
      .all(batch.id) as Array<Record<string, unknown>>;
    return {
      batch,
      backups: backupRows.map((r) => this.rowToBackup(r)),
    };
  }

  markBatchReverted(batchId: string, revertedBackupIds: string[]): void {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare("UPDATE write_batches SET status = 'reverted', updated_at = ? WHERE id = ?")
        .run(now, batchId);
      const stmt = this.db.prepare("UPDATE file_backups SET apply_state = 'reverted' WHERE id = ?");
      for (const id of revertedBackupIds) {
        stmt.run(id);
      }
      this.db
        .prepare("UPDATE file_backups SET apply_state = 'reverted' WHERE batch_id = ? AND apply_state = 'pending'")
        .run(batchId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listFileBackups(missionId: string): FileBackupRecord[] {
    const latest = this.getLatestRecoverableBatch(missionId);
    if (latest) return latest.backups;
    const rows = this.db
      .prepare('SELECT * FROM file_backups WHERE mission_id = ? ORDER BY rowid ASC')
      .all(missionId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToBackup(r));
  }

  clearFileBackups(missionId: string): void {
    this.db.prepare('DELETE FROM file_backups WHERE mission_id = ?').run(missionId);
  }

  private rowToMission(row: Record<string, unknown>): Mission {
    return {
      id: String(row.id),
      projectId: row.project_id == null ? null : String(row.project_id),
      title: String(row.title),
      prompt: String(row.prompt),
      workspacePath: String(row.workspace_path),
      runtimeMode: String(row.runtime_mode) as Mission['runtimeMode'],
      workflowMode: (row.workflow_mode ? String(row.workflow_mode) : 'full') as Mission['workflowMode'],
      resolvedMode: (row.resolved_mode ? String(row.resolved_mode) : 'full') as Mission['resolvedMode'],
      triageReason: row.triage_reason == null ? null : String(row.triage_reason),
      webSearchEnabled: Number(row.web_search_enabled) === 1,
      status: String(row.status) as Mission['status'],
      currentStage: String(row.current_stage) as PipelineStageKey,
      activeAccountId: row.active_account_id == null ? null : String(row.active_account_id),
      limitNotice: row.limit_notice == null ? null : String(row.limit_notice),
      revisionCount: Number(row.revision_count),
      stages: JSON.parse(String(row.stages_json)) as StageRun[],
      subagents: JSON.parse(String(row.subagents_json)) as SubagentInstance[],
      stagedChanges: this.listStagedChanges(String(row.id)),
      hasUndoBackup: Number(row.has_undo_backup) === 1 || Boolean(this.getLatestRecoverableBatch(String(row.id))),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  getMission(id: string): Mission | null {
    const row = this.db.prepare('SELECT * FROM missions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToMission(row) : null;
  }

  getLatestMission(): Mission | null {
    const row = this.db
      .prepare('SELECT id FROM missions ORDER BY created_at DESC LIMIT 1')
      .get() as { id: string } | undefined;
    return row ? this.getMission(row.id) : null;
  }

  listRecentMissions(
    limit = 20,
  ): Array<
    Pick<
      Mission,
      | 'id'
      | 'projectId'
      | 'title'
      | 'status'
      | 'runtimeMode'
      | 'resolvedMode'
      | 'createdAt'
      | 'activeAccountId'
      | 'hasUndoBackup'
    >
  > {
    const rows = this.db
      .prepare(
        'SELECT id, project_id, title, status, runtime_mode, resolved_mode, created_at, active_account_id, has_undo_backup FROM missions ORDER BY created_at DESC LIMIT ?',
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: r.project_id == null ? null : String(r.project_id),
      title: String(r.title),
      status: String(r.status) as Mission['status'],
      runtimeMode: String(r.runtime_mode) as Mission['runtimeMode'],
      resolvedMode: (r.resolved_mode ? String(r.resolved_mode) : 'full') as Mission['resolvedMode'],
      createdAt: String(r.created_at),
      activeAccountId: r.active_account_id == null ? null : String(r.active_account_id),
      hasUndoBackup: Number(r.has_undo_backup) === 1,
    }));
  }

  listProjectMissions(projectId: string, limit = 15): Mission[] {
    const rows = this.db
      .prepare('SELECT * FROM missions WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToMission(r));
  }

  listProjectMissionSummaries(
    projectId: string,
    limit = 20,
  ): Array<
    Pick<
      Mission,
      | 'id'
      | 'projectId'
      | 'title'
      | 'status'
      | 'runtimeMode'
      | 'resolvedMode'
      | 'createdAt'
      | 'activeAccountId'
      | 'hasUndoBackup'
    >
  > {
    const rows = this.db
      .prepare(
        'SELECT id, project_id, title, status, runtime_mode, resolved_mode, created_at, active_account_id, has_undo_backup FROM missions WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      )
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: r.project_id == null ? null : String(r.project_id),
      title: String(r.title),
      status: String(r.status) as Mission['status'],
      runtimeMode: String(r.runtime_mode) as Mission['runtimeMode'],
      resolvedMode: (r.resolved_mode ? String(r.resolved_mode) : 'full') as Mission['resolvedMode'],
      createdAt: String(r.created_at),
      activeAccountId: r.active_account_id == null ? null : String(r.active_account_id),
      hasUndoBackup: Number(r.has_undo_backup) === 1,
    }));
  }

  private rowToProject(row: Record<string, unknown>): Project {
    return {
      id: String(row.id),
      name: String(row.name),
      workspacePath: String(row.workspace_path),
      context: {
        summary: String(row.summary ?? ''),
        decisions: JSON.parse(String(row.decisions_json ?? '[]')) as string[],
        activeGoals: JSON.parse(String(row.active_goals_json ?? '[]')) as string[],
      },
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  ensureDefaultProject(defaultWorkspacePath: string): Project {
    const existing = this.listProjects();
    if (existing.length > 0) return existing[0];
    const resolved = path.resolve(defaultWorkspacePath);
    const baseName = path.basename(resolved);
    const name = baseName && baseName.trim() ? baseName.trim() : 'Default Project';
    return this.createProject({
      id: 'proj-default',
      name,
      workspacePath: resolved,
      summary: `Primary workspace project scoped to ${resolved}.`,
      decisions: [],
      activeGoals: [],
    });
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToProject(r));
  }

  getProject(id: string): Project | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToProject(row) : null;
  }

  createProject(input: {
    id: string;
    name: string;
    workspacePath: string;
    summary?: string;
    decisions?: string[];
    activeGoals?: string[];
  }): Project {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO projects (
          id, name, workspace_path, summary, decisions_json, active_goals_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.id,
        input.name,
        input.workspacePath,
        input.summary ?? '',
        JSON.stringify(input.decisions ?? []),
        JSON.stringify(input.activeGoals ?? []),
        now,
        now,
      );
    return this.getProject(input.id)!;
  }

  updateProject(
    id: string,
    patch: Partial<{ name: string; workspacePath: string }>,
  ): Project | null {
    const current = this.getProject(id);
    if (!current) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE projects SET
          name = ?,
          workspace_path = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(patch.name ?? current.name, patch.workspacePath ?? current.workspacePath, now, id);
    return this.getProject(id);
  }

  updateProjectContext(id: string, patch: Partial<ProjectContextPack>): Project | null {
    const current = this.getProject(id);
    if (!current) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE projects SET
          summary = ?,
          decisions_json = ?,
          active_goals_json = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        patch.summary ?? current.context.summary,
        JSON.stringify(patch.decisions ?? current.context.decisions),
        JSON.stringify(patch.activeGoals ?? current.context.activeGoals),
        now,
        id,
      );
    return this.getProject(id);
  }

  touchProject(id: string): void {
    this.db
      .prepare('UPDATE projects SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  deleteProject(id: string): boolean {
    const res = this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  private rowToProjectMessage(row: Record<string, unknown>): ProjectMessage {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      role: String(row.role) as ProjectMessageRole,
      content: String(row.content),
      profileId: row.profile_id == null ? null : String(row.profile_id),
      profileLabel: row.profile_label == null ? null : String(row.profile_label),
      missionId: row.mission_id == null ? null : String(row.mission_id),
      status: String(row.status) as ProjectMessageStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listProjectMessages(projectId: string, limit = 60): ProjectMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT *, rowid AS _rid FROM project_messages WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
        ) ORDER BY created_at ASC, _rid ASC`,
      )
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToProjectMessage(r));
  }

  saveProjectMessage(msg: ProjectMessage): void {
    this.db
      .prepare(`
        INSERT INTO project_messages (
          id, project_id, role, content, profile_id, profile_label, mission_id, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          content = excluded.content,
          status = excluded.status,
          mission_id = excluded.mission_id,
          updated_at = excluded.updated_at
      `)
      .run(
        msg.id,
        msg.projectId,
        msg.role,
        msg.content,
        msg.profileId,
        msg.profileLabel,
        msg.missionId,
        msg.status,
        msg.createdAt,
        msg.updatedAt,
      );
  }

  countCompletedMissions(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as count FROM missions WHERE status = 'completed'")
      .get() as { count: number };
    return Number(row?.count ?? 0);
  }

  addFeedEntry(entry: FeedEntry): void {
    this.db
      .prepare(`
        INSERT INTO feed_entries (id, timestamp, tag, message, node_id, level)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(entry.id, entry.timestamp, entry.tag, entry.message, entry.nodeId, entry.level);
  }

  listFeedEntries(limit = 60): FeedEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM feed_entries ORDER BY rowid DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      timestamp: String(r.timestamp),
      tag: String(r.tag),
      message: String(r.message),
      nodeId: String(r.node_id),
      level: String(r.level) as FeedEntry['level'],
    }));
  }
}
