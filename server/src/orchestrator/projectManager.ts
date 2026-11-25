import crypto from 'node:crypto';
import {
  classifyLeadMessage,
  WORKFLOW_MODE_META,
  type AccountProfile,
  type CreateProjectRequest,
  type Mission,
  type Project,
  type ProjectDetailResponse,
  type ProjectMessage,
  type RuntimeMode,
  type SendProjectMessageRequest,
  type UpdateProjectContextRequest,
  type UpdateProjectRequest,
} from '@mao/shared';
import { buildProjectContextPack, formatMissionDigest } from '../context/contextPack.js';
import type { OfficeStore } from '../db/store.js';
import type { OfficeEventBus } from '../events/bus.js';
import type { AgentRuntimeAdapter } from '../runtimes/adapter.js';
import { validateWorkspaceRoot } from '../tools/workspace.js';
import type { PipelineOrchestrator } from './pipeline.js';

export class ProjectManager {
  private activeLeadTurns = new Map<string, AbortController>();
  private reportedMissionStatuses = new Set<string>();

  constructor(
    private store: OfficeStore,
    private bus: OfficeEventBus,
    private orchestrator: PipelineOrchestrator,
    private adapters: Record<'codex' | 'mock', AgentRuntimeAdapter>,
  ) {}

  listProjects(): Project[] {
    return this.store.listProjects();
  }

  getProjectDetail(projectId: string): ProjectDetailResponse {
    const project = this.store.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const messages = this.store.listProjectMessages(project.id, 80);
    const recentMissionsFull = this.store.listProjectMissions(project.id, 15);
    const recentMissions = this.store.listProjectMissionSummaries(project.id, 20);
    const contextPreview = buildProjectContextPack({
      project,
      recentMessages: messages,
      recentMissions: recentMissionsFull,
    });
    return {
      project,
      messages,
      recentMissions,
      contextPreview,
    };
  }

  createProject(req: CreateProjectRequest): Project {
    const name = req.name?.trim();
    if (!name) {
      throw new Error('Project name is required.');
    }
    const wsCheck = validateWorkspaceRoot(req.workspacePath ?? '');
    if (!wsCheck.ok) {
      throw new Error(wsCheck.error);
    }

    const decisions = (req.decisions ?? []).map((d) => d.trim()).filter(Boolean);
    const activeGoals = (req.activeGoals ?? []).map((g) => g.trim()).filter(Boolean);

    const project = this.store.createProject({
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      workspacePath: wsCheck.resolved,
      summary: (req.summary ?? '').trim(),
      decisions,
      activeGoals,
    });

    this.bus.emitProjectUpdated(project);
    this.bus.emitFeed('PROJECTS', `Created project "${project.name}" (${project.workspacePath})`, 'reception', 'info');
    return project;
  }

  updateProject(projectId: string, patch: UpdateProjectRequest): Project {
    const cleanPatch: UpdateProjectRequest = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error('Project name cannot be empty.');
      cleanPatch.name = name.slice(0, 80);
    }
    if (patch.workspacePath !== undefined) {
      const wsCheck = validateWorkspaceRoot(patch.workspacePath);
      if (!wsCheck.ok) throw new Error(wsCheck.error);
      cleanPatch.workspacePath = wsCheck.resolved;
    }

    const updated = this.store.updateProject(projectId, cleanPatch);
    if (!updated) throw new Error(`Project not found: ${projectId}`);
    this.bus.emitProjectUpdated(updated);
    return updated;
  }

  updateProjectContext(
    projectId: string,
    patch: UpdateProjectContextRequest,
  ): { project: Project; contextPreview: string } {
    const cleanPatch: UpdateProjectContextRequest = {};
    if (patch.summary !== undefined) {
      if (typeof patch.summary !== 'string') throw new Error('Project summary must be a string.');
      cleanPatch.summary = patch.summary.trim().slice(0, 4000);
    }
    if (patch.decisions !== undefined) {
      if (!Array.isArray(patch.decisions)) throw new Error('Project decisions must be an array.');
      cleanPatch.decisions = patch.decisions
        .map((d) => String(d).trim())
        .filter(Boolean)
        .slice(0, 30);
    }
    if (patch.activeGoals !== undefined) {
      if (!Array.isArray(patch.activeGoals)) throw new Error('Active goals must be an array.');
      cleanPatch.activeGoals = patch.activeGoals
        .map((g) => String(g).trim())
        .filter(Boolean)
        .slice(0, 20);
    }

    const updated = this.store.updateProjectContext(projectId, cleanPatch);
    if (!updated) throw new Error(`Project not found: ${projectId}`);

    this.bus.emitProjectUpdated(updated);
    this.bus.emitFeed('CONTEXT', `Updated portable Context Pack for "${updated.name}".`, 'reception', 'info');

    const contextPreview = buildProjectContextPack({
      project: updated,
      recentMessages: this.store.listProjectMessages(updated.id, 80),
      recentMissions: this.store.listProjectMissions(updated.id, 15),
    });
    return { project: updated, contextPreview };
  }

  deleteProject(projectId: string): { deleted: true; remainingProjects: Project[] } {
    const all = this.store.listProjects();
    if (!all.some((p) => p.id === projectId)) {
      throw new Error(`Project not found: ${projectId}`);
    }
    if (all.length <= 1) {
      throw new Error('At least one project must remain active.');
    }

    this.activeLeadTurns.get(projectId)?.abort();
    this.activeLeadTurns.delete(projectId);

    this.store.deleteProject(projectId);
    this.bus.emitProjectDeleted(projectId);
    return { deleted: true, remainingProjects: this.store.listProjects() };
  }

  private resolveActiveAccount(runtimeMode: RuntimeMode): AccountProfile {
    const active = this.store.getActiveProfile();
    if (!active) {
      throw new Error('No account profile exists. Add a ChatGPT Plus account first.');
    }
    if (runtimeMode === 'codex') {
      if (active.authStatus === 'cooldown') {
        const untilSuffix = active.cooldownUntil ? ` until ${active.cooldownUntil}` : '';
        throw new Error(
          `${active.label} reached its usage limit${untilSuffix}. Wait for reset or switch to another active account for new turns.`,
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

  async sendMessage(
    projectId: string,
    req: SendProjectMessageRequest,
  ): Promise<{ userMessage: ProjectMessage; assistantMessage: ProjectMessage; mission: Mission | null }> {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);

    const content = req.content?.trim();
    if (!content) throw new Error('Message content is required.');

    const runtimeMode: RuntimeMode = req.runtimeMode === 'codex' ? 'codex' : 'mock';
    const webSearchEnabled = req.webSearchEnabled ?? true;
    const activeAccount = this.resolveActiveAccount(runtimeMode);

    if (this.activeLeadTurns.has(projectId)) {
      throw new Error('Ciel is already responding on this project. Wait or click Stop first.');
    }

    const now = new Date().toISOString();
    const userMessage: ProjectMessage = {
      id: `pmsg-${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      role: 'user',
      content,
      profileId: activeAccount.id,
      profileLabel: activeAccount.label,
      missionId: null,
      status: 'completed',
      createdAt: now,
      updatedAt: now,
    };
    this.store.saveProjectMessage(userMessage);
    this.store.touchProject(projectId);
    this.bus.emitProjectMessage(projectId, userMessage);

    const route = classifyLeadMessage(content, req.leadMode ?? 'auto');

    if (route.action === 'delegate') {
      const mission = await this.orchestrator.startMission({
        projectId,
        prompt: content,
        workspacePath: project.workspacePath,
        runtimeMode,
        workflowMode: route.workflowMode,
        webSearchEnabled,
      });

      const modeMeta = WORKFLOW_MODE_META[route.workflowMode];
      const leadTime = new Date().toISOString();
      const assistantMessage: ProjectMessage = {
        id: `pmsg-${crypto.randomUUID().slice(0, 8)}`,
        projectId,
        role: 'lead',
        content: `Delegated to **${modeMeta.label}** (${modeMeta.stageCountLabel}) using **${activeAccount.label}** with your Portable Project Context Pack attached.\n\n> ${route.reason}`,
        profileId: activeAccount.id,
        profileLabel: activeAccount.label,
        missionId: mission.id,
        status: 'completed',
        createdAt: leadTime,
        updatedAt: leadTime,
      };
      this.store.saveProjectMessage(assistantMessage);
      this.store.touchProject(projectId);
      this.bus.emitProjectMessage(projectId, assistantMessage);

      return { userMessage, assistantMessage, mission };
    }

    // Direct conversational turn with Ciel (Lead Agent)
    const assistantTime = new Date(Date.now() + 1).toISOString();
    const assistantMessage: ProjectMessage = {
      id: `pmsg-${crypto.randomUUID().slice(0, 8)}`,
      projectId,
      role: 'lead',
      content: '',
      profileId: activeAccount.id,
      profileLabel: activeAccount.label,
      missionId: null,
      status: 'streaming',
      createdAt: assistantTime,
      updatedAt: assistantTime,
    };
    this.store.saveProjectMessage(assistantMessage);
    this.bus.emitProjectMessage(projectId, assistantMessage);

    const contextBlock = buildProjectContextPack({
      project,
      recentMessages: this.store.listProjectMessages(projectId, 80),
      recentMissions: this.store.listProjectMissions(projectId, 15),
      excludeMessageId: userMessage.id,
    });

    const controller = new AbortController();
    this.activeLeadTurns.set(projectId, controller);

    void this.executeLeadTurn({
      project,
      userPrompt: content,
      assistantMessage,
      profile: activeAccount,
      runtimeMode,
      webSearchEnabled,
      contextBlock,
      controller,
    });

    return { userMessage, assistantMessage, mission: null };
  }

  private async executeLeadTurn(params: {
    project: Project;
    userPrompt: string;
    assistantMessage: ProjectMessage;
    profile: AccountProfile;
    runtimeMode: RuntimeMode;
    webSearchEnabled: boolean;
    contextBlock: string;
    controller: AbortController;
  }): Promise<void> {
    const { project, assistantMessage, profile, runtimeMode, controller } = params;
    const adapter = this.adapters[runtimeMode];

    this.bus.emitPacket('reception', 'reception', 'delegate', `Ciel Lead (${profile.label})`);
    this.bus.emitFeed('CIEL LEAD', `Answering on "${project.name}" via ${profile.label}…`, 'reception', 'info');

    try {
      if (!adapter.runLeadTurn) {
        throw new Error(`Runtime adapter "${runtimeMode}" does not support direct Lead turns.`);
      }

      const res = await adapter.runLeadTurn({
        projectId: project.id,
        prompt: params.userPrompt,
        workspacePath: project.workspacePath,
        profile,
        webSearchEnabled: params.webSearchEnabled,
        projectContextBlock: params.contextBlock,
        signal: controller.signal,
        onChunk: (chunk) => {
          assistantMessage.content += chunk;
          assistantMessage.updatedAt = new Date().toISOString();
          this.bus.emitProjectStream(project.id, assistantMessage.id, chunk);
        },
        onToolActivity: (toolLabel) => {
          this.bus.emitPacket('reception', 'tools', 'tool', toolLabel);
          this.bus.emitFeed('CIEL LEAD', `Inspecting via ${toolLabel}`, 'reception', 'info');
        },
      });

      if (res.rateLimited) {
        const until = new Date(Date.now() + (res.cooldownMinutes ?? 15) * 60_000).toISOString();
        this.store.updateProfile(profile.id, {
          authStatus: 'cooldown',
          cooldownUntil: until,
          usageWindowPercentLeft: 0,
          lastError: `Usage limit reached during Lead turn on "${project.name}". You can switch to another active account and continue with full project context.`,
        });
        this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);

        assistantMessage.status = 'error';
        assistantMessage.content =
          assistantMessage.content.trim() ||
          `${profile.label} reached its ChatGPT Plus usage limit. Switch to another saved account in Accounts [A] — your Project Context Pack is preserved and ready to continue.`;
        assistantMessage.updatedAt = new Date().toISOString();
        this.store.saveProjectMessage(assistantMessage);
        this.bus.emitProjectMessage(project.id, assistantMessage);
        this.bus.emitFeed('USAGE LIMIT', `${profile.label} hit usage limit during Lead Chat.`, 'accounts', 'warning');
        return;
      }

      assistantMessage.content = (res.outputText || assistantMessage.content).trim() || '(No output returned.)';
      assistantMessage.status = 'completed';
      assistantMessage.updatedAt = new Date().toISOString();
      this.store.saveProjectMessage(assistantMessage);
      this.store.touchProject(project.id);

      const nextPct = Math.max(5, profile.usageWindowPercentLeft - 2);
      this.store.updateProfile(profile.id, { usageWindowPercentLeft: nextPct });
      this.bus.emitProfiles(this.store.listProfiles(), this.store.getActiveProfile()?.id ?? null);

      const refreshedProject = this.store.getProject(project.id);
      if (refreshedProject) this.bus.emitProjectUpdated(refreshedProject);
      this.bus.emitProjectMessage(project.id, assistantMessage);
      this.bus.emitPacket('reception', 'whiteboard', 'return', 'Lead reply saved');
      this.bus.emitFeed('CIEL LEAD', `Saved Lead reply to "${project.name}" (${profile.label}).`, 'reception', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cancelled = controller.signal.aborted || /cancelled/i.test(msg);
      assistantMessage.status = cancelled ? 'cancelled' : 'error';
      assistantMessage.content = assistantMessage.content.trim()
        ? `${assistantMessage.content.trim()}\n\n_${cancelled ? 'Cancelled by user.' : `Error: ${msg}`}_`
        : cancelled
        ? '_Cancelled by user._'
        : `Error: ${msg}`;
      assistantMessage.updatedAt = new Date().toISOString();
      this.store.saveProjectMessage(assistantMessage);
      this.bus.emitProjectMessage(project.id, assistantMessage);
      this.bus.emitFeed('CIEL LEAD', msg, 'reception', cancelled ? 'warning' : 'error');
    } finally {
      this.activeLeadTurns.delete(project.id);
    }
  }

  handleMissionSettled(mission: Mission): void {
    if (!mission.projectId) return;
    const dedupeKey = `${mission.id}:${mission.status}`;
    if (this.reportedMissionStatuses.has(dedupeKey)) return;

    const project = this.store.getProject(mission.projectId);
    if (!project) return;
    this.reportedMissionStatuses.add(dedupeKey);

    const prof = mission.activeAccountId ? this.store.getProfile(mission.activeAccountId) : null;
    const digest = formatMissionDigest(mission);
    let text = '';

    if (mission.status === 'waiting_approval') {
      text = `**Diff Review Ready** (${mission.stagedChanges.length} staged file(s)) — Open **Approval Gate [G]** to review unified diffs and approve writes.\n\n${digest}`;
    } else if (mission.status === 'paused_limit') {
      text = `**Mission Paused (Usage Limit)** — Completed stages were saved for resume on **${prof?.label ?? mission.activeAccountId ?? 'active profile'}**.\n\n${mission.limitNotice ?? digest}`;
    } else if (mission.status === 'failed') {
      const errStage = mission.stages.find((s) => s.status === 'failed');
      text = `**Delegated Task Failed**: ${errStage?.error ?? 'Unknown error.'}`;
    } else if (mission.status === 'completed') {
      const completedStages = mission.stages.filter((s) => s.status === 'completed' && s.output.trim());
      const finalOut = completedStages[completedStages.length - 1]?.output.trim() ?? '';
      const appliedCount = mission.stagedChanges.filter((c) => c.status === 'applied').length;
      if (appliedCount > 0) {
        text = `**Workspace Edits Applied** (${appliedCount} file(s) written atomically with Undo snapshot).\n\n${digest}`;
      } else {
        text = finalOut
          ? `**Delegated Result Complete** (${WORKFLOW_MODE_META[mission.resolvedMode].label}):\n\n${finalOut}`
          : `**Delegated Result Complete**: ${digest}`;
      }
    } else {
      return;
    }

    const now = new Date().toISOString();
    const summaryMsg: ProjectMessage = {
      id: `pmsg-${crypto.randomUUID().slice(0, 8)}`,
      projectId: project.id,
      role: 'lead',
      content: text,
      profileId: prof?.id ?? mission.activeAccountId ?? null,
      profileLabel: prof?.label ?? null,
      missionId: mission.id,
      status: mission.status === 'failed' ? 'error' : 'completed',
      createdAt: now,
      updatedAt: now,
    };
    this.store.saveProjectMessage(summaryMsg);
    this.store.touchProject(project.id);
    const updatedProj = this.store.getProject(project.id);
    if (updatedProj) this.bus.emitProjectUpdated(updatedProj);
    this.bus.emitProjectMessage(project.id, summaryMsg);
  }

  cancelTurn(projectId: string): { cancelled: boolean } {
    let cancelled = false;
    const controller = this.activeLeadTurns.get(projectId);
    if (controller) {
      controller.abort();
      cancelled = true;
    }
    const activeMission = this.orchestrator.getActiveMission();
    if (
      activeMission &&
      activeMission.projectId === projectId &&
      (activeMission.status === 'running' || activeMission.status === 'paused')
    ) {
      this.orchestrator.cancel();
      cancelled = true;
    }
    return { cancelled };
  }

  dispose(): void {
    for (const controller of this.activeLeadTurns.values()) {
      controller.abort();
    }
    this.activeLeadTurns.clear();
  }
}
