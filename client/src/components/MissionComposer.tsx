import { useMemo, useState } from 'react';
import { FolderOpen, Globe, Pause, Play, Rocket, Sparkles, Square, Users, X } from 'lucide-react';
import {
  classifyPrompt,
  WORKFLOW_MODE_META,
  type AccountProfile,
  type Mission,
  type WorkflowMode,
} from '@mao/shared';

interface Props {
  activeAccount: AccountProfile | null;
  activeMission: Mission | null;
  prompt: string;
  onPromptChange: (val: string) => void;
  workspacePath: string;
  onWorkspacePathChange: (val: string) => void;
  workflowMode: WorkflowMode;
  onWorkflowModeChange: (mode: WorkflowMode) => void;
  webSearchEnabled: boolean;
  onWebSearchChange: (val: boolean) => void;
  onStartMission: () => Promise<void>;
  onOpenAccounts: () => void;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onCancel: () => Promise<void>;
  onValidateWorkspace: (dir: string) => Promise<{ ok: true; resolved: string } | { ok: false; error: string }>;
  onClose: () => void;
}

export function MissionComposer({
  activeAccount,
  activeMission,
  prompt,
  onPromptChange,
  workspacePath,
  onWorkspacePathChange,
  workflowMode,
  onWorkflowModeChange,
  webSearchEnabled,
  onWebSearchChange,
  onStartMission,
  onOpenAccounts,
  onPause,
  onResume,
  onCancel,
  onValidateWorkspace,
  onClose,
}: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wsCheckMsg, setWsCheckMsg] = useState<string | null>(null);

  const isRunning = activeMission?.status === 'running';
  const isPaused = activeMission?.status === 'paused';
  const busyMission = isRunning || isPaused;

  const triagePreview = useMemo(() => classifyPrompt(prompt, workflowMode), [prompt, workflowMode]);
  const previewMeta = WORKFLOW_MODE_META[triagePreview.resolvedMode];

  const modeChoices: Array<{ id: WorkflowMode; title: string; sub: string }> = [
    { id: 'auto', title: 'Auto (Ciel)', sub: 'Smart triage' },
    { id: 'quick_ask', title: 'Quick Ask', sub: '1 stage · Q&A' },
    { id: 'quick_edit', title: 'Quick Edit', sub: '1 stage + diff' },
    { id: 'research_spec', title: 'Research & Plan', sub: '2 stages · doc' },
    { id: 'full', title: 'Full 5-Stage', sub: 'Approval Gate' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || busyMission) return;
    setError(null);
    setWsCheckMsg(null);
    if (!prompt.trim()) {
      setError('Enter a mission brief before dispatching.');
      return;
    }
    setSubmitting(true);
    try {
      await onStartMission();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleValidateDir = async () => {
    setError(null);
    const res = await onValidateWorkspace(workspacePath);
    if (res.ok) {
      onWorkspacePathChange(res.resolved);
      setWsCheckMsg(`Verified local workspace: ${res.resolved}`);
    } else {
      setWsCheckMsg(null);
      setError(res.error);
    }
  };

  const handleBrowseFolder = async () => {
    if (!window.desktopOffice?.pickWorkspaceFolder) return;
    setError(null);
    const picked = await window.desktopOffice.pickWorkspaceFolder(workspacePath);
    if (!picked) return;
    onWorkspacePathChange(picked);
    const res = await onValidateWorkspace(picked);
    if (res.ok) {
      onWorkspacePathChange(res.resolved);
      setWsCheckMsg(`Selected local workspace: ${res.resolved}`);
    } else {
      setWsCheckMsg(null);
      setError(res.error);
    }
  };

  return (
    <aside
      aria-label="Reception Desk — Mission Brief & Workspace"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-xs bg-cyan-500" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">Reception Desk · Mission Brief</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Configure your mission, scoped workspace folder, and orchestration mode.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Reception drawer"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between overflow-y-auto p-4 space-y-4 text-xs">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="cielMissionPrompt" className="block font-medium text-[var(--text-main)]">
              Mission Brief
            </label>
            <textarea
              id="cielMissionPrompt"
              rows={4}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              placeholder="Describe what Ciel's agents should reason about, research, plan, and draft..."
              className="w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2.5 text-xs leading-relaxed text-[var(--text-main)] placeholder:text-[var(--text-muted)] focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cielWorkspacePath" className="block font-medium text-[var(--text-main)]">
              Scoped Local Workspace Folder
            </label>
            <p className="text-[11px] text-[var(--text-muted)]">
              Read-only in Stages 1–4. Stage 5 writes require your explicit approval.
            </p>
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <FolderOpen
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="cielWorkspacePath"
                  type="text"
                  value={workspacePath}
                  onChange={(e) => onWorkspacePathChange(e.target.value)}
                  className="w-full rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] py-2 pl-8 pr-2.5 font-mono text-[11px] text-[var(--text-main)] focus:border-cyan-500 focus:outline-none"
                />
              </div>
              {window.desktopOffice?.isDesktop && (
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-muted)] px-2.5 py-2 font-medium text-[var(--text-main)] hover:border-cyan-500 cursor-pointer"
                >
                  Browse…
                </button>
              )}
              <button
                type="button"
                onClick={handleValidateDir}
                className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-muted)] px-2.5 py-2 font-medium text-[var(--text-main)] hover:border-cyan-500 cursor-pointer"
              >
                Verify
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block font-medium text-[var(--text-main)]">Workflow Mode</span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {modeChoices.map((choice) => {
                const selected = workflowMode === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => onWorkflowModeChange(choice.id)}
                    className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? choice.id === 'quick_edit'
                          ? 'border-amber-500 bg-amber-500/20 text-[var(--text-main)]'
                          : 'border-cyan-500 bg-cyan-500/15 text-[var(--text-main)]'
                        : 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    <div className="font-semibold text-[11px]">{choice.title}</div>
                    <div className="text-[10px] opacity-80">{choice.sub}</div>
                  </button>
                );
              })}
            </div>

            {workflowMode === 'auto' && (
              <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-2 text-[11px] space-y-0.5">
                <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-main)]">
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                    Ciel Triage Preview: {previewMeta.label}
                  </span>
                  <span className="font-mono text-[10px] opacity-80">{previewMeta.stageCountLabel}</span>
                </div>
                <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">{triagePreview.reason}</p>
              </div>
            )}

            {triagePreview.resolvedMode === 'quick_edit' && (
              <div className="rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                <strong>Lightweight Diff Review:</strong> Quick Edit routes straight to Engineering Bay, then pauses for
                per-file diff review before writing cleanly with Undo recovery.
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <span className="block font-medium text-[var(--text-main)]">Active ChatGPT Plus Account</span>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2">
              <div className="min-w-0">
                <div className="font-semibold text-[var(--text-main)] truncate">
                  {activeAccount ? activeAccount.label : 'No profile selected'}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {activeAccount?.authStatus === 'authenticated'
                    ? `Signed in · ${activeAccount.usageWindowPercentLeft}% window remaining`
                    : activeAccount?.authStatus === 'cooldown'
                    ? 'Usage limit cooldown active'
                    : 'Not signed in — click Sign In to authenticate via Codex'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAccounts}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                  activeAccount?.authStatus === 'authenticated'
                    ? 'border border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-main)] hover:border-blue-500'
                    : 'bg-blue-600 text-white hover:bg-blue-500'
                }`}
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {activeAccount?.authStatus === 'authenticated' ? 'Accounts [A]' : 'Sign In [A]'}
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2.5 cursor-pointer">
            <span className="flex items-center gap-2 font-medium text-[var(--text-main)]">
              <Globe className="h-4 w-4 text-emerald-500" aria-hidden="true" />
              Enable Web Search in Stage 2 (Research)
            </span>
            <input
              type="checkbox"
              checked={webSearchEnabled}
              onChange={(e) => onWebSearchChange(e.target.checked)}
              className="accent-cyan-500 cursor-pointer"
            />
          </label>

          {error && (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-400">
              {error}
            </div>
          )}
          {wsCheckMsg && (
            <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-500">
              {wsCheckMsg}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-[var(--surface-border)] pt-3">
          {busyMission && (
            <div className="flex items-center gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={onPause}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-muted)] px-3 py-2 font-medium text-[var(--text-main)] hover:border-amber-500 cursor-pointer"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pause
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onResume}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-500 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Resume
                </button>
              )}
              {confirmCancel ? (
                <button
                  type="button"
                  onClick={async () => {
                    await onCancel();
                    setConfirmCancel(false);
                  }}
                  className="rounded-lg bg-red-600 px-3 py-2 font-medium text-white hover:bg-red-500 cursor-pointer"
                >
                  Confirm Stop
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmCancel(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 font-medium text-red-400 hover:bg-red-500/20 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  Stop
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || busyMission}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
          >
            <Rocket className="h-4 w-4" aria-hidden="true" />
            {submitting
              ? 'Dispatching…'
              : `Dispatch ${previewMeta.label} (${previewMeta.stageCountLabel})`}
          </button>
        </div>
      </form>
    </aside>
  );
}
