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
  StageRun,
  StagedChangeStatus,
  StagedFileChange,
  SubagentInstance,
} from '@mao/shared';

export interface FileBackupRecord {
  id: string;
  missionId: string;
  relativePath: string;
  existed: boolean;
  originalContent: string | null;
  createdAt: string;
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
        original_content TEXT,
        proposed_content TEXT,
        unified_diff TEXT NOT NULL,
        rationale TEXT NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_backups (
        id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        existed INTEGER NOT NULL,
        original_content TEXT,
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
          id, title, prompt, workspace_path, runtime_mode,
          workflow_mode, resolved_mode, triage_reason, web_search_enabled,
          status, current_stage, active_account_id, limit_notice, revision_count,
          stages_json, subagents_json, has_undo_backup, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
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
        id, mission_id, relative_path, action, original_content,
        proposed_content, unified_diff, rationale, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of changes) {
      stmt.run(
        c.id,
        missionId,
        c.relativePath,
        c.action,
        c.originalContent,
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
      originalContent: r.original_content == null ? null : String(r.original_content),
      proposedContent: r.proposed_content == null ? null : String(r.proposed_content),
      unifiedDiff: String(r.unified_diff),
      rationale: String(r.rationale),
      status: String(r.status) as StagedChangeStatus,
    }));
  }

  saveFileBackups(missionId: string, backups: FileBackupRecord[]): void {
    this.db.prepare('DELETE FROM file_backups WHERE mission_id = ?').run(missionId);
    const stmt = this.db.prepare(`
      INSERT INTO file_backups (id, mission_id, relative_path, existed, original_content, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const b of backups) {
      stmt.run(b.id, missionId, b.relativePath, b.existed ? 1 : 0, b.originalContent, b.createdAt);
    }
  }

  listFileBackups(missionId: string): FileBackupRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM file_backups WHERE mission_id = ? ORDER BY rowid ASC')
      .all(missionId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      missionId: String(r.mission_id),
      relativePath: String(r.relative_path),
      existed: Number(r.existed) === 1,
      originalContent: r.original_content == null ? null : String(r.original_content),
      createdAt: String(r.created_at),
    }));
  }

  clearFileBackups(missionId: string): void {
    this.db.prepare('DELETE FROM file_backups WHERE mission_id = ?').run(missionId);
  }

  getMission(id: string): Mission | null {
    const row = this.db.prepare('SELECT * FROM missions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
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
      hasUndoBackup: Number(row.has_undo_backup) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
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
      'id' | 'title' | 'status' | 'runtimeMode' | 'resolvedMode' | 'createdAt' | 'activeAccountId' | 'hasUndoBackup'
    >
  > {
    const rows = this.db
      .prepare(
        'SELECT id, title, status, runtime_mode, resolved_mode, created_at, active_account_id, has_undo_backup FROM missions ORDER BY created_at DESC LIMIT ?',
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      status: String(r.status) as Mission['status'],
      runtimeMode: String(r.runtime_mode) as Mission['runtimeMode'],
      resolvedMode: (r.resolved_mode ? String(r.resolved_mode) : 'full') as Mission['resolvedMode'],
      createdAt: String(r.created_at),
      activeAccountId: r.active_account_id == null ? null : String(r.active_account_id),
      hasUndoBackup: Number(r.has_undo_backup) === 1,
    }));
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
