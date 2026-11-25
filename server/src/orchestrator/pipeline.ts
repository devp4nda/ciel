import crypto from 'node:crypto';
import {
  classifyPrompt,
  WORKFLOW_MODE_META,
  type AccountProfile,
  type ApprovalDecisionRequest,
  type DepartmentId,
  type Mission,
  type PipelineStageKey,
  type StageRun,
  type StartMissionRequest,
  type SubagentInstance,
} from '@mao/shared';
import type { OfficeStore, WriteBatchRecord } from '../db/store.js';
import { buildProjectContextPack } from '../context/contextPack.js';
import type { OfficeEventBus } from '../events/bus.js';
import type { AgentRuntimeAdapter } from '../runtimes/adapter.js';
import {
  executeBatchWrites,
  prepareBatchBackups,
  stageProposedEdits,
  undoAppliedBackupsDetailed,
  validateWorkspaceRoot,
  type BatchWriteHooks,
} from '../tools/workspace.js';

const AGENT_STAGES: Array<Exclude<PipelineStageKey, 'approval'>> = [
  'reasoning',
  'research',
  'planning',
  'code_draft',
];

const STAGE_META: Array<{
  key: PipelineStageKey;
  label: string;
  departmentId: DepartmentId | null;
  role: string;
  deskIndex: number;
}> = [
  { key: 'reasoning', label: '1. Reasoning', departmentId: 'dept-strategy', role: 'Reasoner', deskIndex: 0 },
  { key: 'research', label: '2. Research', departmentId: 'dept-research', role: 'Researcher', deskIndex: 0 },
  { key: 'planning', label: '3. Writing / Plan', departmentId: 'dept-strategy', role: 'Planner', deskIndex: 1 },
  { key: 'code_draft', label: '4. Code Drafting', departmentId: 'dept-engineering', role: 'Code Drafter', deskIndex: 0 },
  { key: 'approval', label: '5. Human Approval', departmentId: null, role: 'Approval Gate', deskIndex: 0 },
];

export class PipelineOrchestrator {
  private activeMission: Mission | null = null;
  private abortController: AbortController | null = null;
  private pauseRequested = false;
  private pauseResolvers: Array<() => void> = [];
  private missionSettledListener: ((mission: Mission) => void) | null = null;

  constructor(
    private store: OfficeStore,
    private bus: OfficeEventBus,
    private adapters: Record<'codex' | 'mock', AgentRuntimeAdapter>,
    private writeHooks?: BatchWriteHooks,
  ) {
    this.activeMission = this.store.getLatestMission();
  }

  setMissionSettledListener(listener: (mission: Mission) => void): void {
    this.missionSettledListener = listener;
  }

  private notifySettled(mission: Mission): void {
    if (!this.missionSettledListener) return;
    try {
      this.missionSettledListener(mission);
    } catch {
      // Keep orchestrator resilient against observer errors
    }
  }

  getActiveMission(): Mission | null {
    return this.activeMission;
  }

  /**
   * Resolves the SINGLE active ChatGPT Plus account powering the office.
   * Never fires multiple ChatGPT Plus accounts simultaneously.
   */
  private resolveActiveAccount(runtimeMode: 'codex' | 'mock'): AccountProfile {
    const active = this.store.getActiveProfile();
    if (!active) {
      throw new Error('No account profile exists. Add a ChatGPT Plus account first.');
    }

    if (runtimeMode === 'codex') {
      if (active.authStatus === 'cooldown') {
        const untilSuffix = active.cooldownUntil ? ` until ${active.cooldownUntil}` : '';
        throw new Error(
          `${active.label} reached its usage limit${untilSuffix}. Wait for the limit window to reset and resume on ${active.label}.`,
        );
      }
      if (active.authStatus !== 'authenticated') {
        throw new Error(
          `Active account "${active.label}" is not signed in. Sign in under Accounts [A] or switch to Demo Mode.`,
        );
      }
    }

    return active;
  }

  private async waitIfPaused(signal: AbortSignal): Promise<void> {
    while (this.pauseRequested) {
      if (signal.aborted) throw new Error('Mission cancelled.');
      await new Promise<void>((resolve) => this.pauseResolvers.push(resolve));
    }
  }

  private persistAndEmit(mission: Mission): void {
    mission.updatedAt = new Date().toISOString();
    this.store.saveMission(mission);
    this.activeMission = mission;
    this.bus.emitMission(mission);
  }

  async startMission(req: StartMissionRequest): Promise<Mission> {
    if (
      this.activeMission &&
      (this.activeMission.status === 'running' || this.activeMission.status === 'paused')
    ) {
      throw new Error('A mission is already in progress. Pause/Stop it before starting another.');
    }

    const prompt = req.prompt.trim();
    if (!prompt) throw new Error('Mission prompt is required.');

    const wsCheck = validateWorkspaceRoot(req.workspacePath);
    if (!wsCheck.ok) throw new Error(wsCheck.error);

    const activeAccount = this.resolveActiveAccount(req.runtimeMode);
    const triage = classifyPrompt(prompt, req.workflowMode ?? 'auto');
    const modeMeta = WORKFLOW_MODE_META[triage.resolvedMode];

    const now = new Date().toISOString();
    const missionId = `mis-${crypto.randomUUID().slice(0, 8)}`;
    const title = req.title?.trim() || prompt.slice(0, 56);

    const stages: StageRun[] = STAGE_META.map((s) => {
      const isSkipped =
        s.key === 'approval' ? !triage.requiresApproval : !triage.activeStages.includes(s.key);
      return {
        stageKey: s.key,
        label: s.label,
        departmentId: s.departmentId,
        assignedProfileId: s.key === 'approval' || isSkipped ? null : activeAccount.id,
        status: isSkipped ? 'skipped' : 'pending',
        output: '',
        startedAt: null,
        completedAt: null,
        error: null,
      };
    });

    const mission: Mission = {
      id: missionId,
      projectId: req.projectId ?? null,
      title,
      prompt,
      workspacePath: wsCheck.resolved,
      runtimeMode: req.runtimeMode,
      workflowMode: triage.requestedMode,
      resolvedMode: triage.resolvedMode,
      triageReason: triage.reason,
      webSearchEnabled: req.webSearchEnabled,
      status: 'running',
      currentStage: triage.activeStages[0],
      activeAccountId: activeAccount.id,
      limitNotice: null,
      revisionCount: 0,
      stages,
      subagents: [],
      stagedChanges: [],
      hasUndoBackup: false,
      createdAt: now,
      updatedAt: now,
    };

    this.pauseRequested = false;
    this.abortController = new AbortController();
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'RECEPTION',
      `Dispatched "${mission.title}" via ${activeAccount.label} (${mission.runtimeMode === 'codex' ? 'Live ChatGPT Plus' : 'Demo Mode'})`,
      'reception',
      'info',
    );
    this.bus.emitFeed(
      'CIEL TRIAGE',
      `Routed as ${modeMeta.label} (${modeMeta.stageCountLabel}): ${triage.reason}`,
      'reception',
      'info',
    );

    void this.executePipelineStages(mission, triage.activeStages);
    return mission;
  }

  private async executePipelineStages(
    mission: Mission,
    stageKeys: Array<Exclude<PipelineStageKey, 'approval'>>,
    revisionFeedback?: string,
  ): Promise<void> {
    const adapter = this.adapters[mission.runtimeMode];
    const signal = this.abortController?.signal ?? new AbortController().signal;
    let prevNodeId: string = 'reception';

    try {
      for (const stageKey of stageKeys) {
        await this.waitIfPaused(signal);
        if (signal.aborted) throw new Error('Mission cancelled.');

        const meta = STAGE_META.find((m) => m.key === stageKey)!;
        const departmentId = meta.departmentId!;
        const stageRun = mission.stages.find((s) => s.stageKey === stageKey)!;
        const activeAccount = this.resolveActiveAccount(mission.runtimeMode);

        mission.activeAccountId = activeAccount.id;
        mission.limitNotice = null;
        stageRun.assignedProfileId = activeAccount.id;
        stageRun.departmentId = departmentId;
        stageRun.status = 'running';
        stageRun.startedAt = new Date().toISOString();
        stageRun.error = null;
        mission.currentStage = stageKey;

        // Visual handoff packet between physical isometric departments
        const packetKind =
          prevNodeId === 'reception' ? 'mission' : prevNodeId === departmentId ? 'delegate' : 'handoff';
        this.bus.emitPacket(prevNodeId, departmentId, packetKind, meta.label);
        prevNodeId = departmentId;

        const subagent: SubagentInstance = {
          id: `sub-${crypto.randomUUID().slice(0, 6)}`,
          missionId: mission.id,
          profileId: activeAccount.id,
          departmentId,
          stageKey,
          role: stageKey === 'research' && mission.webSearchEnabled ? 'Web Scout' : meta.role,
          deskIndex: meta.deskIndex,
          state: 'walking',
          summary: `${meta.label} · powered by ${activeAccount.label}`,
          streamedOutput: '',
          tokensEstimated: 0,
          startedAt: new Date().toISOString(),
          completedAt: null,
        };
        mission.subagents.push(subagent);
        this.persistAndEmit(mission);
        this.bus.emitFeed(
          meta.label,
          `Spawned ${subagent.role} (${activeAccount.label})`,
          departmentId,
          'info',
        );

        subagent.state = 'working';
        this.persistAndEmit(mission);

        const priorOutputs: Partial<Record<PipelineStageKey, string>> = {};
        for (const s of mission.stages) {
          if (s.status === 'completed' && s.output) priorOutputs[s.stageKey] = s.output;
        }

        let projectContextBlock: string | undefined;
        if (mission.projectId) {
          const project = this.store.getProject(mission.projectId);
          if (project) {
            projectContextBlock = buildProjectContextPack({
              project,
              recentMessages: this.store.listProjectMessages(project.id, 30),
              recentMissions: this.store.listProjectMissions(project.id, 10).filter((m) => m.id !== mission.id),
            });
          }
        }

        const result = await adapter.runStage({
          missionId: mission.id,
          prompt: mission.prompt,
          workspacePath: mission.workspacePath,
          stageKey,
          resolvedMode: mission.resolvedMode,
          profile: activeAccount,
          webSearchEnabled: mission.webSearchEnabled,
          priorOutputs,
          projectContextBlock,
          revisionFeedback: stageKey === 'code_draft' ? revisionFeedback : undefined,
          signal,
          onChunk: (chunk) => {
            subagent.streamedOutput += chunk;
            subagent.tokensEstimated += Math.max(1, Math.round(chunk.length / 4));
            stageRun.output = subagent.streamedOutput;
            this.bus.emitStream(mission.id, subagent.id, chunk, subagent.tokensEstimated);
          },
          onToolActivity: (toolLabel) => {
            subagent.state = 'tool_call';
            this.bus.emitPacket(departmentId, 'tools', 'tool', toolLabel);
            this.bus.emitFeed(subagent.role, `Invoked tool: ${toolLabel}`, departmentId, 'info');
            this.persistAndEmit(mission);
          },
        });

        // Graceful Pause on Usage Limit -> Save completed stages; user resumes same profile once limit resets!
        if (result.rateLimited) {
          const until = new Date(Date.now() + (result.cooldownMinutes ?? 15) * 60_000).toISOString();
          this.store.updateProfile(activeAccount.id, {
            authStatus: 'cooldown',
            cooldownUntil: until,
            usageWindowPercentLeft: 0,
            lastError: 'ChatGPT Plus usage limit reached. Resume this mission on this profile after cooldown resets.',
          });
          this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);

          stageRun.status = 'pending';
          stageRun.error = `${activeAccount.label} hit its usage limit during ${meta.label}.`;
          subagent.state = 'paused';
          mission.status = 'paused_limit';
          mission.currentStage = stageKey;
          mission.limitNotice = `${activeAccount.label} reached its ChatGPT Plus usage limit during ${meta.label}. Completed stages are saved — once ${activeAccount.label}'s limit window resets, click Resume Mission to continue from ${meta.label}.`;
          this.persistAndEmit(mission);
          this.bus.emitFeed('USAGE LIMIT', mission.limitNotice, 'accounts', 'warning');
          this.notifySettled(mission);
          return;
        }

        stageRun.output = result.outputText || subagent.streamedOutput;
        stageRun.status = 'completed';
        stageRun.completedAt = new Date().toISOString();
        subagent.state = 'completed';
        subagent.completedAt = stageRun.completedAt;

        const nextPct = Math.max(5, activeAccount.usageWindowPercentLeft - 4);
        this.store.updateProfile(activeAccount.id, { usageWindowPercentLeft: nextPct });
        this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);

        if (stageKey === 'code_draft') {
          const proposed = result.proposedEdits ?? [];
          const staged = stageProposedEdits(mission.workspacePath, mission.id, proposed);
          this.store.replaceStagedChanges(mission.id, staged);
          mission.stagedChanges = staged;
        }

        this.persistAndEmit(mission);
        this.bus.emitFeed(meta.label, `${subagent.role} completed (${activeAccount.label})`, departmentId, 'success');
      }

      const modeMeta = WORKFLOW_MODE_META[mission.resolvedMode];
      const approvalStage = mission.stages.find((s) => s.stageKey === 'approval')!;

      if (!modeMeta.requiresApproval) {
        approvalStage.status = 'skipped';
        approvalStage.completedAt = new Date().toISOString();
        approvalStage.output = 'Read-only workflow — no workspace file changes required.';
        mission.status = 'completed';
        this.bus.emitPacket(prevNodeId, 'reception', 'return', `${modeMeta.label} ready`);
        this.persistAndEmit(mission);
        this.bus.emitFeed(
          'CIEL',
          `${modeMeta.label} completed — answer ready in War Room Whiteboard.`,
          'whiteboard',
          'success',
        );
        this.notifySettled(mission);
        return;
      }

      // Stage 5: Diff Review & Human Approval Gate (both Full 5-Stage and Quick Edit)
      approvalStage.status = 'waiting_approval';
      approvalStage.startedAt = new Date().toISOString();
      mission.currentStage = 'approval';
      mission.status = 'waiting_approval';

      const reviewLabel =
        mission.resolvedMode === 'quick_edit'
          ? `Quick Edit diff review: ${mission.stagedChanges.length} file(s) staged for per-file approval.`
          : `Paused for human review: ${mission.stagedChanges.length} staged workspace change(s) ready.`;

      this.bus.emitPacket(prevNodeId, 'gate', 'approval', `${mission.stagedChanges.length} staged diffs`);
      this.persistAndEmit(mission);
      this.bus.emitFeed('APPROVAL GATE', reviewLabel, 'gate', 'warning');
      this.notifySettled(mission);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cancelled = signal.aborted || /cancelled/i.test(msg);
      const currentStage = mission.stages.find((s) => s.stageKey === mission.currentStage);
      if (currentStage && currentStage.status === 'running') {
        currentStage.status = cancelled ? 'skipped' : 'failed';
        currentStage.error = msg;
      }
      for (const s of mission.subagents) {
        if (s.state === 'working' || s.state === 'walking' || s.state === 'tool_call') {
          s.state = 'failed';
        }
      }
      mission.status = cancelled ? 'cancelled' : 'failed';
      this.persistAndEmit(mission);
      this.bus.emitFeed('CIEL', msg, 'reception', cancelled ? 'warning' : 'error');
      this.notifySettled(mission);
    }
  }

  /**
   * Resumes a usage-limit paused mission on the SAME profile once its cooldown has
   * expired or auth status is ready, without repeating completed or skipped stages.
   */
  resumeAfterLimit(missionId: string): Mission {
    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);
    if (mission.status !== 'paused_limit' && mission.status !== 'paused') {
      throw new Error(`Mission cannot resume from status "${mission.status}".`);
    }

    const profileId = mission.activeAccountId ?? this.store.getActiveProfile()?.id;
    if (!profileId) {
      throw new Error('No profile is associated with this mission.');
    }
    let profile = this.store.getProfile(profileId);
    if (!profile) {
      throw new Error(`Mission profile not found: ${profileId}`);
    }

    if (profile.authStatus === 'cooldown') {
      const cooldownUntilMs = profile.cooldownUntil ? Date.parse(profile.cooldownUntil) : 0;
      if (cooldownUntilMs > Date.now()) {
        throw new Error(
          `${profile.label} is still in usage cooldown until ${profile.cooldownUntil}. Wait for the usage window to reset before resuming.`,
        );
      }
      profile =
        this.store.updateProfile(profile.id, {
          authStatus: 'authenticated',
          cooldownUntil: null,
          usageWindowPercentLeft: 100,
          lastError: null,
        }) ?? profile;
      this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);
    }

    if (mission.runtimeMode === 'codex' && profile.authStatus !== 'authenticated') {
      throw new Error(`${profile.label} is not signed in. Verify sign-in before resuming.`);
    }

    if (!profile.isActive) {
      this.store.setActiveProfile(profile.id);
      this.bus.emitProfiles(this.store.listProfiles(), profile.id);
    }

    const remaining = AGENT_STAGES.filter((key) => {
      const st = mission.stages.find((s) => s.stageKey === key);
      return Boolean(st) && st!.status !== 'completed' && st!.status !== 'skipped';
    });

    this.pauseRequested = false;
    this.abortController = new AbortController();
    mission.activeAccountId = profile.id;
    mission.limitNotice = null;
    mission.status = 'running';
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'RESUME',
      `Resumed ${mission.title} on ${profile.label} from ${remaining[0] ?? 'approval'}.`,
      'accounts',
      'success',
    );

    void this.executePipelineStages(mission, remaining);
    return mission;
  }

  pause(): Mission {
    if (!this.activeMission || this.activeMission.status !== 'running') {
      throw new Error('No running mission to pause.');
    }
    this.pauseRequested = true;
    this.activeMission.status = 'paused';
    for (const s of this.activeMission.subagents) {
      if (s.state === 'working') s.state = 'paused';
    }
    this.persistAndEmit(this.activeMission);
    this.bus.emitFeed('CIEL', 'Mission paused by user.', 'reception', 'warning');
    return this.activeMission;
  }

  resume(): Mission {
    if (!this.activeMission || this.activeMission.status !== 'paused') {
      throw new Error('No paused mission to resume.');
    }
    this.pauseRequested = false;
    this.activeMission.status = 'running';
    for (const s of this.activeMission.subagents) {
      if (s.state === 'paused') s.state = 'working';
    }
    this.persistAndEmit(this.activeMission);
    const resolvers = this.pauseResolvers.splice(0);
    for (const r of resolvers) r();
    this.bus.emitFeed('CIEL', 'Mission resumed.', 'reception', 'info');
    return this.activeMission;
  }

  cancel(): Mission {
    if (!this.activeMission) throw new Error('No active mission to cancel.');
    this.pauseRequested = false;
    const resolvers = this.pauseResolvers.splice(0);
    for (const r of resolvers) r();
    this.abortController?.abort();
    this.activeMission.status = 'cancelled';
    this.activeMission.limitNotice = null;
    this.persistAndEmit(this.activeMission);
    return this.activeMission;
  }

  async handleApproval(missionId: string, req: ApprovalDecisionRequest): Promise<Mission> {
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      throw new Error('Malformed approval decision payload.');
    }
    if (req.decision !== 'approve' && req.decision !== 'revise') {
      throw new Error('Invalid approval decision. Expected "approve" or "revise".');
    }

    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);
    if (mission.status !== 'waiting_approval') {
      throw new Error(`Mission is not waiting for approval (current status: ${mission.status}).`);
    }

    if (req.decision === 'revise') {
      if (req.feedback !== undefined && typeof req.feedback !== 'string') {
        throw new Error('Revision feedback must be a string.');
      }
      const feedback = req.feedback?.trim() || 'Please refine the code draft.';
      mission.revisionCount += 1;
      mission.status = 'running';
      const approvalStage = mission.stages.find((s) => s.stageKey === 'approval')!;
      approvalStage.status = 'pending';
      const codeStage = mission.stages.find((s) => s.stageKey === 'code_draft')!;
      codeStage.status = 'pending';
      codeStage.output = '';
      this.abortController = new AbortController();
      this.persistAndEmit(mission);
      this.bus.emitFeed('APPROVAL GATE', `Revision #${mission.revisionCount} requested: "${feedback}"`, 'gate', 'warning');

      void this.executePipelineStages(mission, ['code_draft'], feedback);
      return mission;
    }

    // Fail closed on missing, non-array, duplicate, or unknown change IDs
    if (!Array.isArray(req.approvedChangeIds)) {
      throw new Error('approvedChangeIds must be provided as an explicit array of staged change IDs.');
    }

    const pendingById = new Map(
      mission.stagedChanges.filter((c) => c.status === 'pending').map((c) => [c.id, c]),
    );
    const chosenIds = new Set<string>();
    for (const id of req.approvedChangeIds) {
      if (typeof id !== 'string' || !id.trim()) {
        throw new Error('approvedChangeIds contains an invalid change ID.');
      }
      if (chosenIds.has(id)) {
        throw new Error(`Duplicate change ID in approval selection: ${id}`);
      }
      if (!pendingById.has(id)) {
        throw new Error(`Unknown or non-pending change ID in approval selection: ${id}`);
      }
      chosenIds.add(id);
    }

    const approvalStage = mission.stages.find((s) => s.stageKey === 'approval')!;

    // Explicit empty selection -> apply ZERO files cleanly without failing open to "approve all"
    if (chosenIds.size === 0) {
      for (const chg of mission.stagedChanges) {
        if (chg.status === 'pending') {
          chg.status = 'rejected';
          this.store.updateStagedChangeStatus(chg.id, 'rejected');
        }
      }
      approvalStage.status = 'completed';
      approvalStage.completedAt = new Date().toISOString();
      approvalStage.output = 'Approved 0 file(s); no workspace files were modified.';
      mission.status = 'completed';
      mission.hasUndoBackup = Boolean(this.store.getLatestRecoverableBatch(mission.id));
      this.persistAndEmit(mission);
      this.bus.emitFeed(
        'APPROVAL GATE',
        'No changes selected for apply; rejected all staged edits with zero disk writes.',
        'gate',
        'info',
      );
      return mission;
    }

    const toApply = mission.stagedChanges.filter((c) => chosenIds.has(c.id));
    const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
    const backups = prepareBatchBackups(mission.workspacePath, mission.id, batchId, toApply);

    const now = new Date().toISOString();
    const batch: WriteBatchRecord = {
      id: batchId,
      missionId: mission.id,
      status: 'in_progress',
      error: null,
      createdAt: now,
      updatedAt: now,
    };

    // Persist complete batch recovery records BEFORE mutating any workspace file
    this.store.beginWriteBatch(batch, backups);

    let appliedIds: string[];
    try {
      appliedIds = executeBatchWrites(mission.workspacePath, toApply, backups, {
        ...this.writeHooks,
        onFileApplied: (backupId, changeId) => {
          this.store.markBackupAndChangeApplied(backupId, changeId);
          const chg = mission.stagedChanges.find((c) => c.id === changeId);
          if (chg) chg.status = 'applied';
          this.writeHooks?.onFileApplied?.(backupId, changeId);
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.finishWriteBatch(batchId, 'partial_failure', msg);
      mission.hasUndoBackup = true;
      this.persistAndEmit(mission);
      this.bus.emitFeed(
        'APPROVAL GATE',
        `Write batch partially failed (${msg}). Durable Undo recovery snapshot preserved.`,
        'gate',
        'error',
      );
      throw err;
    }

    this.store.finishWriteBatch(batchId, 'applied');

    const appliedSet = new Set(appliedIds);
    for (const chg of mission.stagedChanges) {
      if (!appliedSet.has(chg.id) && chg.status === 'pending') {
        chg.status = 'rejected';
        this.store.updateStagedChangeStatus(chg.id, 'rejected');
      }
    }

    approvalStage.status = 'completed';
    approvalStage.completedAt = new Date().toISOString();
    approvalStage.output = `Applied ${appliedIds.length} approved file change(s) to ${mission.workspacePath}.`;
    mission.status = 'completed';
    mission.hasUndoBackup = backups.length > 0;

    this.bus.emitPacket('gate', 'tools', 'return', `Applied ${appliedIds.length} files`);
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'APPROVAL GATE',
      `Approved & wrote ${appliedIds.length} file(s) atomically to local workspace (Undo snapshot saved).`,
      'gate',
      'success',
    );
    this.notifySettled(mission);
    return mission;
  }

  undoLastApply(missionId: string): { mission: Mission; restoredPaths: string[] } {
    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);

    const recoverable = this.store.getLatestRecoverableBatch(mission.id);
    const backups = recoverable ? recoverable.backups : this.store.listFileBackups(mission.id);
    if (backups.length === 0) {
      throw new Error('No undo backup snapshot available for this mission.');
    }

    const { restoredPaths, revertedBackupIds } = undoAppliedBackupsDetailed(mission.workspacePath, backups);
    if (recoverable) {
      this.store.markBatchReverted(recoverable.batch.id, revertedBackupIds);
    } else {
      this.store.clearFileBackups(mission.id);
    }

    for (const chg of mission.stagedChanges) {
      if (chg.status === 'applied') {
        chg.status = 'reverted';
        this.store.updateStagedChangeStatus(chg.id, 'reverted');
      }
    }

    mission.hasUndoBackup = Boolean(this.store.getLatestRecoverableBatch(mission.id));
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'UNDO',
      `Restored ${restoredPaths.length} workspace file(s) to pre-apply state.`,
      'gate',
      'warning',
    );
    return { mission, restoredPaths };
  }
}
