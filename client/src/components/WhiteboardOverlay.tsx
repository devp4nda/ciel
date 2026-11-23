import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEPARTMENTS,
  WORKFLOW_MODE_META,
  type AccountProfile,
  type Mission,
  type PipelineStageKey,
} from '@mao/shared';

interface Props {
  mission: Mission | null;
  profiles: AccountProfile[];
  onClose: () => void;
  onOpenGate: () => void;
  onOpenAccounts: () => void;
}

const DEFAULT_STAGES: Array<{ stageKey: PipelineStageKey; label: string }> = [
  { stageKey: 'reasoning', label: '1. Reasoning' },
  { stageKey: 'research', label: '2. Research' },
  { stageKey: 'planning', label: '3. Writing / Plan' },
  { stageKey: 'code_draft', label: '4. Code Drafting' },
  { stageKey: 'approval', label: '5. Human Approval' },
];

export function WhiteboardOverlay({ mission, profiles, onClose, onOpenGate, onOpenAccounts }: Props) {
  const [selectedStage, setSelectedStage] = useState<PipelineStageKey>(
    mission?.currentStage ?? 'reasoning',
  );

  useEffect(() => {
    if (!mission) return;
    const running = mission.stages.find((s) => s.status === 'running' || s.status === 'waiting_approval');
    if (running) {
      setSelectedStage(running.stageKey);
      return;
    }
    const lastCompleted = [...mission.stages]
      .reverse()
      .find((s) => s.status === 'completed' || (s.output && s.status !== 'skipped'));
    if (lastCompleted) {
      setSelectedStage(lastCompleted.stageKey);
      return;
    }
    const firstActive = mission.stages.find((s) => s.status !== 'skipped');
    if (firstActive) setSelectedStage(firstActive.stageKey);
  }, [mission?.id, mission?.status, mission?.currentStage]);

  const stages =
    mission?.stages ??
    DEFAULT_STAGES.map((s) => ({
      ...s,
      departmentId: null,
      assignedProfileId: null,
      status: 'pending' as const,
      output: '',
      startedAt: null,
      completedAt: null,
      error: null,
    }));

  const activeStage = stages.find((s) => s.stageKey === selectedStage) ?? stages[0];

  return (
    <aside
      aria-label="War Room Whiteboard — 5-Stage Pipeline"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-lg flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-xs bg-blue-500" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">
              War Room Whiteboard · Pipeline
            </h2>
            {mission && (
              <span className="rounded-md border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-main)]">
                {WORKFLOW_MODE_META[mission.resolvedMode]?.label ?? 'Full 5-Stage'}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            {mission
              ? `${mission.title}${mission.triageReason ? ` · ${mission.triageReason}` : ''}`
              : 'Dispatch a mission from Reception to watch active stages progress.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Whiteboard drawer"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        <div className="space-y-1.5" role="tablist" aria-label="Pipeline stages">
          {stages.map((st) => {
            const isSel = st.stageKey === activeStage.stageKey;
            const deptName = st.departmentId
              ? DEPARTMENTS.find((d) => d.id === st.departmentId)?.name
              : st.stageKey === 'approval'
              ? 'Approval Gate Vault'
              : 'Studio';
            const acctName = st.assignedProfileId
              ? profiles.find((p) => p.id === st.assignedProfileId)?.label
              : null;
            const owner = acctName ? `${deptName} · ${acctName}` : deptName;

            const Icon =
              st.status === 'completed'
                ? CheckCircle2
                : st.status === 'running'
                ? Loader2
                : st.status === 'waiting_approval'
                ? ShieldAlert
                : st.status === 'skipped'
                ? SkipForward
                : st.status === 'failed'
                ? XCircle
                : Clock;

            const tone =
              st.status === 'completed'
                ? 'text-emerald-500'
                : st.status === 'running'
                ? 'text-blue-500'
                : st.status === 'waiting_approval'
                ? 'text-amber-500'
                : st.status === 'failed'
                ? 'text-red-500'
                : 'text-[var(--text-muted)]';

            return (
              <button
                key={st.stageKey}
                type="button"
                role="tab"
                aria-selected={isSel}
                onClick={() => setSelectedStage(st.stageKey)}
                className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                  isSel
                    ? 'border-blue-500 bg-blue-500/15'
                    : st.status === 'skipped'
                    ? 'border-[var(--surface-border)] bg-[var(--surface-bg)] opacity-55 hover:opacity-85'
                    : 'border-[var(--surface-border)] bg-[var(--surface-bg)] hover:border-blue-500/60'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${tone} ${st.status === 'running' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-main)] truncate">{st.label}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{owner}</div>
                  </div>
                </div>
                <span className={`font-mono text-[11px] capitalize shrink-0 ${tone}`}>
                  {st.status.replace('_', ' ')}
                </span>
              </button>
            );
          })}
        </div>

        {mission?.status === 'paused_limit' && (
          <button
            type="button"
            onClick={onOpenAccounts}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Usage Limit Paused — Open Profile to Resume Same Account
          </button>
        )}

        {mission?.status === 'waiting_approval' && (
          <button
            type="button"
            onClick={onOpenGate}
            className="w-full rounded-lg bg-amber-500 px-3 py-2 font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
          >
            Open Approval Gate Vault ({mission.stagedChanges.length} staged diffs)
          </button>
        )}

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            {activeStage.label} Transcript
          </div>
          <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-main)]">
            {activeStage.output ||
              activeStage.error ||
              (activeStage.status === 'skipped'
                ? `Skipped in ${WORKFLOW_MODE_META[mission?.resolvedMode ?? 'full']?.label ?? 'this'} mode.`
                : 'No output recorded for this stage yet.')}
          </pre>
        </div>

        {mission?.resolvedMode === 'quick_edit' && mission.stagedChanges.length > 0 && (
          <details className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5">
            <summary className="cursor-pointer font-semibold text-[var(--text-main)]">
              Quick Edit File Diffs ({mission.stagedChanges.length})
            </summary>
            <div className="mt-2 space-y-2">
              {mission.stagedChanges.map((chg) => (
                <div key={chg.id} className="rounded border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2">
                  <div className="flex items-center justify-between font-mono text-[10px] font-semibold text-[var(--text-main)]">
                    <span>{chg.relativePath}</span>
                    <span className="uppercase text-emerald-600 dark:text-emerald-400">{chg.status}</span>
                  </div>
                  <pre className="mt-1 max-h-36 overflow-auto whitespace-pre font-mono text-[10px] text-[var(--text-main)]">
                    {chg.unifiedDiff}
                  </pre>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </aside>
  );
}
