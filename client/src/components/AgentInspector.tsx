import { Users, X } from 'lucide-react';
import type { AccountProfile, DepartmentInfo, Mission } from '@mao/shared';

interface Props {
  department: DepartmentInfo;
  activeAccount: AccountProfile | null;
  mission: Mission | null;
  onOpenAccounts: () => void;
  onClose: () => void;
}

export function AgentInspector({
  department,
  activeAccount,
  mission,
  onOpenAccounts,
  onClose,
}: Props) {
  const deptSubagents = mission
    ? mission.subagents.filter((s) => s.departmentId === department.id)
    : [];
  const deptStages = mission
    ? mission.stages.filter((s) => s.departmentId === department.id)
    : [];

  const latestOutput =
    deptSubagents[deptSubagents.length - 1]?.streamedOutput ||
    deptStages.find((s) => s.output)?.output ||
    '';

  const dotClass =
    department.colorSlot === 'blue'
      ? 'bg-blue-500'
      : department.colorSlot === 'emerald'
      ? 'bg-emerald-500'
      : 'bg-amber-500';

  return (
    <aside
      aria-label={`${department.name} Inspector`}
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-xs shrink-0 ${dotClass}`} aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)] truncate">
              {department.name}
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)] leading-snug">
            {department.description}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close department inspector"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Powered-by Active Account Card */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Powered by Single Active Account
            </div>
            <div className="mt-0.5 font-semibold text-[var(--text-main)] truncate">
              {activeAccount ? activeAccount.label : 'No account selected'}
              {activeAccount && (
                <span className="ml-1.5 font-mono text-[11px] font-normal text-[var(--text-muted)]">
                  ({activeAccount.authStatus === 'authenticated'
                    ? `${activeAccount.usageWindowPercentLeft}% window`
                    : activeAccount.authStatus === 'cooldown'
                    ? 'Cooldown'
                    : 'Demo / Standby'})
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenAccounts}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
          >
            <Users className="h-3.5 w-3.5 text-blue-500" aria-hidden="true" />
            Switch
          </button>
        </div>

        {/* Spawned Subagents in this Department */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Department Subagents ({deptSubagents.length})
          </div>
          {deptSubagents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--surface-border)] p-3 text-center text-[var(--text-muted)]">
              No subagents active in {department.name} yet. Dispatch a mission from Reception.
            </div>
          ) : (
            <div className="space-y-1.5">
              {deptSubagents.map((sub) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-main)] truncate">{sub.role}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{sub.summary}</div>
                  </div>
                  <div className="text-right font-mono shrink-0">
                    <div className="capitalize text-[var(--text-main)]">{sub.state.replace('_', ' ')}</div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {sub.tokensEstimated} tok
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Output Stream */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Live Department Output
          </div>
          <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-main)]">
            {latestOutput || `Subagent transcripts for ${department.name} stream here in real time.`}
          </pre>
        </div>
      </div>
    </aside>
  );
}
