import { useEffect, useRef, useState } from 'react';
import {
  Brain,
  Check,
  FolderOpen,
  FolderPlus,
  Globe,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  Presentation,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  classifyLeadMessage,
  type AccountProfile,
  type CreateProjectRequest,
  type Mission,
  type Project,
  type ProjectDetailResponse,
  type ProjectLeadMode,
  type RuntimeMode,
  type UpdateProjectContextRequest,
} from '@mao/shared';
import { MarkdownContent } from './MarkdownContent';

export type DeskLayoutMode = 'studio' | 'split' | 'focus';

interface Props {
  layout: DeskLayoutMode;
  onChangeLayout: (layout: DeskLayoutMode) => void;
  projects: Project[];
  activeProjectId: string | null;
  projectDetail: ProjectDetailResponse | null;
  detailLoading: boolean;
  onSelectProject: (id: string) => void;
  onCreateProject: (req: CreateProjectRequest) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onSaveContext: (id: string, patch: UpdateProjectContextRequest) => Promise<void>;
  onSendMessage: (
    projectId: string,
    content: string,
    leadMode: ProjectLeadMode,
    runtimeMode: RuntimeMode,
    webSearchEnabled: boolean,
  ) => Promise<void>;
  onCancelTurn: (projectId: string) => Promise<void>;
  onValidateWorkspace: (dir: string) => Promise<{ ok: true; resolved: string } | { ok: false; error: string }>;
  activeAccount: AccountProfile | null;
  activeMission: Mission | null;
  runtimeMode: RuntimeMode;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  webSearchEnabled: boolean;
  onWebSearchChange: (val: boolean) => void;
  onOpenAccounts: () => void;
  onOpenGate: () => void;
  onOpenWhiteboard: () => void;
}

const LEAD_MODE_OPTIONS: Array<{ id: ProjectLeadMode; label: string }> = [
  { id: 'auto', label: 'Auto (Ciel)' },
  { id: 'direct_chat', label: 'Direct Chat' },
  { id: 'quick_ask', label: 'Quick Ask' },
  { id: 'research_spec', label: 'Research & Plan' },
  { id: 'quick_edit', label: 'Quick Edit' },
  { id: 'full', label: 'Full 5-Stage' },
];

export function ProjectLeadDesk({
  layout,
  onChangeLayout,
  projects,
  activeProjectId,
  projectDetail,
  detailLoading,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onSaveContext,
  onSendMessage,
  onCancelTurn,
  onValidateWorkspace,
  activeAccount,
  activeMission,
  runtimeMode,
  onRuntimeModeChange,
  webSearchEnabled,
  onWebSearchChange,
  onOpenAccounts,
  onOpenGate,
  onOpenWhiteboard,
}: Props) {
  const [tab, setTab] = useState<'chat' | 'context'>('chat');
  const [showNewProject, setShowNewProject] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPath, setNewPath] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [creating, setCreating] = useState(false);

  const [draftMsg, setDraftMsg] = useState('');
  const [leadMode, setLeadMode] = useState<ProjectLeadMode>('auto');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Context Pack editor fields
  const project = projectDetail?.project ?? projects.find((p) => p.id === activeProjectId) ?? null;
  const [summaryDraft, setSummaryDraft] = useState('');
  const [decisionsDraft, setDecisionsDraft] = useState<string[]>([]);
  const [goalsDraft, setGoalsDraft] = useState<string[]>([]);
  const [decisionInput, setDecisionInput] = useState('');
  const [goalInput, setGoalInput] = useState('');
  const [savingCtx, setSavingCtx] = useState(false);
  const [savedCtxBanner, setSavedCtxBanner] = useState(false);
  const [showRawContext, setShowRawContext] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!project) return;
    setSummaryDraft(project.context.summary);
    setDecisionsDraft(project.context.decisions);
    setGoalsDraft(project.context.activeGoals);
    setSavedCtxBanner(false);
  }, [project?.id, project?.updatedAt]);

  useEffect(() => {
    if (tab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [projectDetail?.messages.length, projectDetail?.messages[projectDetail.messages.length - 1]?.content, tab]);

  if (layout === 'studio') return null;

  const messages = projectDetail?.messages ?? [];
  const isStreaming = messages.some((m) => m.status === 'streaming');
  const missionBusyForProject = Boolean(
    activeMission &&
      activeMission.projectId === project?.id &&
      (activeMission.status === 'running' || activeMission.status === 'paused'),
  );
  const routePreview = draftMsg.trim() ? classifyLeadMessage(draftMsg, leadMode) : null;

  const handleBrowseNewProject = async () => {
    if (!window.desktopOffice?.pickWorkspaceFolder) return;
    const picked = await window.desktopOffice.pickWorkspaceFolder(newPath || project?.workspacePath);
    if (picked) {
      setNewPath(picked);
      if (!newName.trim()) {
        const parts = picked.replace(/[\\/]+$/, '').split(/[\\/]/);
        setNewName(parts[parts.length - 1] || 'My Project');
      }
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setError(null);
    if (!newName.trim() || !newPath.trim()) {
      setError('Enter both a project name and a local folder path.');
      return;
    }
    setCreating(true);
    try {
      const check = await onValidateWorkspace(newPath.trim());
      if (!check.ok) {
        setError(check.error);
        return;
      }
      await onCreateProject({
        name: newName.trim(),
        workspacePath: check.resolved,
        summary: newSummary.trim(),
      });
      setNewName('');
      setNewPath('');
      setNewSummary('');
      setShowNewProject(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || sending || isStreaming) return;
    const trimmed = draftMsg.trim();
    if (!trimmed) return;
    setError(null);
    setSending(true);
    try {
      await onSendMessage(project.id, trimmed, leadMode, runtimeMode, webSearchEnabled);
      setDraftMsg('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleSaveContext = async () => {
    if (!project || savingCtx) return;
    setError(null);
    setSavingCtx(true);
    try {
      await onSaveContext(project.id, {
        summary: summaryDraft,
        decisions: decisionsDraft,
        activeGoals: goalsDraft,
      });
      setSavedCtxBanner(true);
      setTimeout(() => setSavedCtxBanner(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCtx(false);
    }
  };

  const addDecision = () => {
    const val = decisionInput.trim();
    if (!val) return;
    setDecisionsDraft((prev) => [...prev, val]);
    setDecisionInput('');
  };

  const addGoal = () => {
    const val = goalInput.trim();
    if (!val) return;
    setGoalsDraft((prev) => [...prev, val]);
    setGoalInput('');
  };

  const panelClass =
    layout === 'focus'
      ? 'pixel-panel fixed left-4 right-4 top-16 bottom-16 z-30 mx-auto flex max-w-4xl flex-col rounded-xl overflow-hidden'
      : 'pixel-panel fixed left-4 top-16 bottom-16 z-20 flex w-[calc(100vw-2rem)] max-w-lg flex-col rounded-xl overflow-hidden';

  return (
    <aside aria-label="Ciel Project Lead Desk" className={panelClass}>
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--surface-border)] px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-[var(--text-main)] truncate">
              Ciel Lead Desk · Project Hub
            </h2>
            <p className="text-[10px] text-[var(--text-muted)] truncate">
              Context persists locally across account switches
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenAccounts}
            title="Switch active ChatGPT Plus profile (project context preserved)"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-1 text-[10px] font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
          >
            <Users className="h-3 w-3 text-blue-500" aria-hidden="true" />
            <span className="max-w-[96px] truncate">
              {activeAccount ? activeAccount.label.replace('ChatGPT ', '') : 'Profile'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChangeLayout(layout === 'focus' ? 'split' : 'focus')}
            aria-label={layout === 'focus' ? 'Exit Focus mode to Split view' : 'Expand to Focus mode'}
            title={layout === 'focus' ? 'Split Studio View' : 'Distraction-Free Focus Mode'}
            className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            {layout === 'focus' ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => onChangeLayout('studio')}
            aria-label="Hide Project Lead Desk"
            title="Collapse to Full 2.5D Studio [C]"
            className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Project Selector Row */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--surface-border)] bg-[var(--surface-bg)] px-3.5 py-2 text-xs">
        <select
          aria-label="Active project"
          value={project?.id ?? ''}
          onChange={(e) => onSelectProject(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-1 font-medium text-[var(--text-main)] focus:outline-none cursor-pointer"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => {
            setShowNewProject((v) => !v);
            if (!newPath && project?.workspacePath) setNewPath(project.workspacePath);
          }}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium cursor-pointer ${
            showNewProject
              ? 'border-cyan-500 bg-cyan-500/15 text-[var(--text-main)]'
              : 'border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-main)] hover:border-cyan-500'
          }`}
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          New Project
        </button>

        {project && projects.length > 1 && (
          confirmDeleteId === project.id ? (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  await onDeleteProject(project.id);
                  setConfirmDeleteId(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
              className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
            >
              Confirm Delete
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(project.id)}
              title="Delete project"
              aria-label="Delete selected project"
              className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:border-red-500 hover:text-red-500 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )
        )}
      </div>

      {project && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--surface-border)] px-3.5 py-1 text-[10px] text-[var(--text-muted)] font-mono">
          <span className="truncate flex items-center gap-1">
            <FolderOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
            {project.workspacePath}
          </span>
          <span className="shrink-0">
            {project.context.decisions.length} decision(s) · {project.context.activeGoals.length} goal(s)
          </span>
        </div>
      )}

      {/* Inline New Project Form */}
      {showNewProject && (
        <form
          onSubmit={handleCreateSubmit}
          className="border-b border-[var(--surface-border)] bg-[var(--surface-muted)]/40 p-3 space-y-2 text-xs"
        >
          <div className="font-semibold text-[var(--text-main)]">Create Project Workspace</div>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Project Name (e.g., Ciel Desktop App)"
            className="w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs text-[var(--text-main)] focus:outline-none"
          />
          <div className="flex gap-1.5">
            <input
              type="text"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="C:\path\to\project\folder"
              className="min-w-0 flex-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-main)] focus:outline-none"
            />
            {window.desktopOffice?.isDesktop && (
              <button
                type="button"
                onClick={handleBrowseNewProject}
                className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
              >
                Browse…
              </button>
            )}
          </div>
          <input
            type="text"
            value={newSummary}
            onChange={(e) => setNewSummary(e.target.value)}
            placeholder="Optional one-line project summary for Ciel…"
            className="w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs text-[var(--text-main)] focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowNewProject(false)}
              className="rounded-lg border border-[var(--surface-border)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              {creating ? 'Creating…' : 'Create Project'}
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div className="flex border-b border-[var(--surface-border)] px-3.5 pt-2 gap-1.5 text-xs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'chat'}
          onClick={() => setTab('chat')}
          className={`inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-1.5 font-medium cursor-pointer ${
            tab === 'chat'
              ? 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-main)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
          Lead Chat ({messages.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'context'}
          onClick={() => setTab('context')}
          className={`inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3 py-1.5 font-medium cursor-pointer ${
            tab === 'context'
              ? 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-main)]'
              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-main)]'
          }`}
        >
          <Brain className="h-3.5 w-3.5" aria-hidden="true" />
          Context Pack
        </button>
      </div>

      {error && (
        <div role="alert" className="mx-3.5 mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {/* Tab Body */}
      {tab === 'chat' ? (
        <>
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {detailLoading && messages.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)]">Loading project conversation…</div>
            ) : messages.length === 0 ? (
              <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3.5 text-xs space-y-1.5">
                <div className="font-semibold text-[var(--text-main)]">
                  Start talking to Ciel for &ldquo;{project?.name ?? 'this project'}&rdquo;
                </div>
                <p className="text-[var(--text-muted)] leading-relaxed">
                  Ask questions directly or describe a coding/research task — Ciel keeps your local summary, decisions,
                  and conversation synchronized even when you switch ChatGPT Plus profiles.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                const linkedMission =
                  msg.missionId && activeMission?.id === msg.missionId ? activeMission : null;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                      isUser
                        ? 'ml-6 border-blue-500/40 bg-blue-500/10'
                        : 'mr-2 border-[var(--surface-border)] bg-[var(--surface-bg)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[var(--text-main)]">
                          {isUser ? 'You' : 'Ciel (Lead Agent)'}
                        </span>
                        {msg.profileLabel && (
                          <span className="rounded border border-[var(--surface-border)] bg-[var(--surface-card)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--text-muted)]">
                            via {msg.profileLabel}
                          </span>
                        )}
                        {msg.status === 'streaming' && (
                          <span className="font-mono text-cyan-600 dark:text-cyan-400">streaming…</span>
                        )}
                      </div>
                      <span className="font-mono text-[9px] text-[var(--text-muted)]">
                        {new Date(msg.createdAt).toLocaleTimeString()}
                      </span>
                    </div>

                    {isUser ? (
                      <p className="whitespace-pre-wrap leading-relaxed text-[var(--text-main)]">
                        {msg.content}
                      </p>
                    ) : (
                      <MarkdownContent content={msg.content || (msg.status === 'streaming' ? 'Thinking…' : '')} />
                    )}

                    {msg.missionId && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={onOpenWhiteboard}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
                        >
                          <Presentation className="h-3 w-3" aria-hidden="true" />
                          View Room Output [W]
                        </button>
                        {linkedMission?.status === 'waiting_approval' && (
                          <button
                            type="button"
                            onClick={onOpenGate}
                            className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                          >
                            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                            Review Staged Diffs [G]
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSend}
            className="border-t border-[var(--surface-border)] bg-[var(--surface-card)] p-3 space-y-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <select
                aria-label="Lead routing mode"
                value={leadMode}
                onChange={(e) => setLeadMode(e.target.value as ProjectLeadMode)}
                className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-1 font-mono text-[10px] text-[var(--text-main)] cursor-pointer"
              >
                {LEAD_MODE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => onRuntimeModeChange(runtimeMode === 'codex' ? 'mock' : 'codex')}
                className={`rounded-lg border px-2 py-1 font-mono text-[10px] font-medium cursor-pointer ${
                  runtimeMode === 'codex'
                    ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-main)]'
                }`}
                title="Toggle between Demo Simulation and Live ChatGPT Plus"
              >
                {runtimeMode === 'codex' ? 'Live Plus' : 'Demo'}
              </button>

              <button
                type="button"
                onClick={() => onWebSearchChange(!webSearchEnabled)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium cursor-pointer ${
                  webSearchEnabled
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-muted)]'
                }`}
                title="Enable web search"
              >
                <Globe className="h-3 w-3" aria-hidden="true" />
                Web
              </button>

              {routePreview && (
                <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)] truncate">
                  → {routePreview.action === 'direct_chat' ? 'Direct Chat' : routePreview.workflowMode}
                </span>
              )}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                aria-label="Message Ciel Lead Agent"
                value={draftMsg}
                onChange={(e) => setDraftMsg(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend(e);
                  }
                }}
                placeholder="Talk to Ciel or delegate work (Enter to send, Shift+Enter for newline)…"
                className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs text-[var(--text-main)] placeholder:text-[var(--text-muted)] focus:border-cyan-500 focus:outline-none"
              />

              {isStreaming || missionBusyForProject ? (
                <button
                  type="button"
                  onClick={() => project && void onCancelTurn(project.id)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-red-600 px-3 font-semibold text-white hover:bg-red-500 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!project || !draftMsg.trim() || sending}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  Send
                </button>
              )}
            </div>
          </form>
        </>
      ) : (
        /* Portable Context Pack Editor */
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
          <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 p-2.5 text-[11px] text-[var(--text-main)] leading-relaxed">
            <strong>Account-Agnostic Project Memory:</strong> Everything here lives locally in Ciel&apos;s SQLite store and
            is injected automatically whenever you send a message or switch ChatGPT Plus accounts.
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ctxSummary" className="block font-semibold text-[var(--text-main)]">
              Project Summary
            </label>
            <textarea
              id="ctxSummary"
              rows={4}
              value={summaryDraft}
              onChange={(e) => setSummaryDraft(e.target.value)}
              placeholder="Summarize what this project is, tech stack, and current architecture…"
              className="w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2 text-xs text-[var(--text-main)] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--text-main)]">Pinned Key Decisions</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={decisionInput}
                onChange={(e) => setDecisionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addDecision();
                  }
                }}
                placeholder="Add architectural or product decision…"
                className="min-w-0 flex-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs text-[var(--text-main)] focus:outline-none"
              />
              <button
                type="button"
                onClick={addDecision}
                className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <ul className="space-y-1">
              {decisionsDraft.map((d, idx) => (
                <li
                  key={`${idx}-${d}`}
                  className="flex items-start justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5"
                >
                  <span className="leading-snug">{d}</span>
                  <button
                    type="button"
                    onClick={() => setDecisionsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove decision"
                    className="text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-[var(--text-main)]">Active Goals</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addGoal();
                  }
                }}
                placeholder="Add active goal or milestone…"
                className="min-w-0 flex-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs text-[var(--text-main)] focus:outline-none"
              />
              <button
                type="button"
                onClick={addGoal}
                className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <ul className="space-y-1">
              {goalsDraft.map((g, idx) => (
                <li
                  key={`${idx}-${g}`}
                  className="flex items-start justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5"
                >
                  <span className="leading-snug">{g}</span>
                  <button
                    type="button"
                    onClick={() => setGoalsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove goal"
                    className="text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleSaveContext}
              disabled={savingCtx}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              {savedCtxBanner ? <Check className="h-3.5 w-3.5" /> : null}
              {savingCtx ? 'Saving…' : savedCtxBanner ? 'Context Saved' : 'Save Context Pack'}
            </button>
            <button
              type="button"
              onClick={() => setShowRawContext((v) => !v)}
              className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-main)] cursor-pointer"
            >
              {showRawContext ? 'Hide Prompt Preview' : 'Preview Injected Prompt'}
            </button>
          </div>

          {showRawContext && projectDetail?.contextPreview && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                <span>EXACT CONTEXT SENT ON NEXT ACCOUNT TURN</span>
                <span>{projectDetail.contextPreview.length} chars</span>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2.5 font-mono text-[10px] leading-relaxed text-[var(--text-main)]">
                {projectDetail.contextPreview}
              </pre>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
