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
import type { OfficeStore } from '../db/store.js';
import type { OfficeEventBus } from '../events/bus.js';
import type { AgentRuntimeAdapter } from '../runtimes/adapter.js';
import {
  applyApprovedChanges,
  createStagedChange,
  undoAppliedBackups,
  validateWorkspaceRoot,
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

  constructor(
    private store: OfficeStore,
    private bus: OfficeEventBus,
    private adapters: Record<'codex' | 'mock', AgentRuntimeAdapter>,
  ) {
    this.activeMission = this.store.getLatestMission();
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
        throw new Error(
          `${active.label} is in usage cooldown. Open Active Account [A] to switch to a standby ChatGPT Plus account.`,
        );
      }
      if (active.authStatus !== 'authenticated') {
        throw new Error(
          `Active account "${active.label}" is not signed in. Sign in under Active Account [A] or switch to Demo Mode.`,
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

        const result = await adapter.runStage({
          missionId: mission.id,
          prompt: mission.prompt,
          workspacePath: mission.workspacePath,
          stageKey,
          resolvedMode: mission.resolvedMode,
          profile: activeAccount,
          webSearchEnabled: mission.webSearchEnabled,
          priorOutputs,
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

        // Graceful Pause on Usage Limit -> User can manually switch to a standby account & resume exact stage!
        if (result.rateLimited) {
          const until = new Date(Date.now() + (result.cooldownMinutes ?? 15) * 60_000).toISOString();
          this.store.updateProfile(activeAccount.id, {
            authStatus: 'cooldown',
            cooldownUntil: until,
            usageWindowPercentLeft: 0,
            lastError: 'ChatGPT Plus usage window reached. Switch to a standby account to continue.',
          });
          this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);

          stageRun.status = 'pending';
          stageRun.error = `${activeAccount.label} hit its usage limit during ${meta.label}.`;
          subagent.state = 'paused';
          mission.status = 'paused_limit';
          mission.currentStage = stageKey;
          mission.limitNotice = `${activeAccount.label} reached its ChatGPT Plus usage limit during ${meta.label}. Completed stages are saved — switch to a standby account and click Resume.`;
          this.persistAndEmit(mission);
          this.bus.emitFeed('USAGE LIMIT', mission.limitNotice, 'accounts', 'warning');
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
          const staged = proposed.map((edit) => createStagedChange(mission.workspacePath, mission.id, edit));
          this.store.replaceStagedChanges(mission.id, staged);
          mission.stagedChanges = staged;
        }

        this.persistAndEmit(mission);
        this.bus.emitFeed(meta.label, `${subagent.role} completed (${activeAccount.label})`, departmentId, 'success');
      }

      const modeMeta = WORKFLOW_MODE_META[mission.resolvedMode];
      const approvalStage = mission.stages.find((s) => s.stageKey === 'approval')!;

      if (modeMeta.autoApplyEdits) {
        approvalStage.status = 'skipped';
        approvalStage.completedAt = new Date().toISOString();

        if (mission.stagedChanges.length > 0) {
          const { appliedIds, backups } = applyApprovedChanges(
            mission.workspacePath,
            mission.id,
            mission.stagedChanges,
          );
          this.store.saveFileBackups(mission.id, backups);
          const appliedSet = new Set(appliedIds);
          for (const chg of mission.stagedChanges) {
            if (appliedSet.has(chg.id)) {
              chg.status = 'applied';
              this.store.updateStagedChangeStatus(chg.id, 'applied');
            }
          }
          mission.hasUndoBackup = backups.length > 0;
          approvalStage.output = `Auto-applied ${appliedIds.length} file change(s) directly via Quick Edit (Undo backup saved).`;
          mission.status = 'completed';
          this.bus.emitPacket(prevNodeId, 'reception', 'return', `Applied ${appliedIds.length} file(s)`);
          this.persistAndEmit(mission);
          this.bus.emitFeed(
            'QUICK EDIT',
            `Applied ${appliedIds.length} file(s) directly to local workspace (Undo snapshot saved).`,
            'dept-engineering',
            'success',
          );
        } else {
          approvalStage.output = 'Quick Edit finished with no file changes proposed.';
          mission.status = 'completed';
          this.bus.emitPacket(prevNodeId, 'reception', 'return', 'No file changes');
          this.persistAndEmit(mission);
          this.bus.emitFeed(
            'QUICK EDIT',
            'Quick Edit finished with no file changes proposed.',
            'dept-engineering',
            'info',
          );
        }
        return;
      }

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
        return;
      }

      // Stage 5: Human Approval Gate (Full 5-Stage workflow)
      approvalStage.status = 'waiting_approval';
      approvalStage.startedAt = new Date().toISOString();
      mission.currentStage = 'approval';
      mission.status = 'waiting_approval';

      this.bus.emitPacket(prevNodeId, 'gate', 'approval', `${mission.stagedChanges.length} staged diffs`);
      this.persistAndEmit(mission);
      this.bus.emitFeed(
        'APPROVAL GATE',
        `Paused for human review: ${mission.stagedChanges.length} staged workspace change(s) ready.`,
        'gate',
        'warning',
      );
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
    }
  }

  /**
   * Switches to the user-selected standby ChatGPT Plus account and resumes
   * directly from the exact interrupted stage without repeating completed work.
   */
  resumeWithAccount(missionId: string, profileId: string): Mission {
    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);
    if (mission.status !== 'paused_limit' && mission.status !== 'paused') {
      throw new Error(`Mission cannot resume from status "${mission.status}".`);
    }

    const target = this.store.getProfile(profileId);
    if (!target) throw new Error(`Account profile not found: ${profileId}`);
    if (target.authStatus === 'cooldown') {
      throw new Error(`${target.label} is also in cooldown. Choose another standby account.`);
    }
    if (mission.runtimeMode === 'codex' && target.authStatus !== 'authenticated') {
      throw new Error(`${target.label} is not signed in. Complete codex login first before resuming.`);
    }

    // Atomically switch the single active account
    this.store.setActiveProfile(profileId);
    this.bus.emitProfiles(this.store.listProfiles(), profileId);

    const remaining = AGENT_STAGES.filter((key) => {
      const st = mission.stages.find((s) => s.stageKey === key);
      return Boolean(st) && st!.status !== 'completed' && st!.status !== 'skipped';
    });

    this.pauseRequested = false;
    this.abortController = new AbortController();
    mission.activeAccountId = profileId;
    mission.limitNotice = null;
    mission.status = 'running';
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'ACCOUNTS',
      `Switched to ${target.label} — resuming mission from ${remaining[0] ?? 'approval'}!`,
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
    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);
    if (mission.status !== 'waiting_approval') {
      throw new Error(`Mission is not waiting for approval (current status: ${mission.status}).`);
    }

    if (req.decision === 'revise') {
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

    const chosenIds = new Set(
      req.approvedChangeIds && req.approvedChangeIds.length > 0
        ? req.approvedChangeIds
        : mission.stagedChanges.map((c) => c.id),
    );
    const toApply = mission.stagedChanges.filter((c) => chosenIds.has(c.id));

    const { appliedIds, backups } = applyApprovedChanges(mission.workspacePath, mission.id, toApply);
    this.store.saveFileBackups(mission.id, backups);

    const appliedSet = new Set(appliedIds);
    for (const chg of mission.stagedChanges) {
      const nextStatus = appliedSet.has(chg.id) ? 'applied' : 'rejected';
      chg.status = nextStatus;
      this.store.updateStagedChangeStatus(chg.id, nextStatus);
    }

    const approvalStage = mission.stages.find((s) => s.stageKey === 'approval')!;
    approvalStage.status = 'completed';
    approvalStage.completedAt = new Date().toISOString();
    approvalStage.output = `Applied ${appliedIds.length} approved file change(s) to ${mission.workspacePath}.`;
    mission.status = 'completed';
    mission.hasUndoBackup = backups.length > 0;

    this.bus.emitPacket('gate', 'tools', 'return', `Applied ${appliedIds.length} files`);
    this.persistAndEmit(mission);
    this.bus.emitFeed(
      'APPROVAL GATE',
      `Approved & wrote ${appliedIds.length} file(s) to local workspace (Undo snapshot saved).`,
      'gate',
      'success',
    );
    return mission;
  }

  undoLastApply(missionId: string): { mission: Mission; restoredPaths: string[] } {
    const mission = this.activeMission?.id === missionId ? this.activeMission : this.store.getMission(missionId);
    if (!mission) throw new Error(`Mission not found: ${missionId}`);

    const backups = this.store.listFileBackups(mission.id);
    if (backups.length === 0) {
      throw new Error('No undo backup snapshot available for this mission.');
    }

    const restoredPaths = undoAppliedBackups(mission.workspacePath, backups);
    this.store.clearFileBackups(mission.id);

    for (const chg of mission.stagedChanges) {
      if (chg.status === 'applied') {
        chg.status = 'reverted';
        this.store.updateStagedChangeStatus(chg.id, 'reverted');
      }
    }

    mission.hasUndoBackup = false;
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
