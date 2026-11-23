import { useEffect, useState } from 'react';
import { CheckCircle2, FileCode2, RotateCcw, ShieldAlert, Trash2, Undo2, X } from 'lucide-react';
import type { Mission } from '@mao/shared';
import { ApiRequestError } from '../api/client';

interface Props {
  mission: Mission | null;
  onClose: () => void;
  onApprove: (approvedChangeIds: string[]) => Promise<void>;
  onRevise: (feedback: string) => Promise<void>;
  onUndoApply: () => Promise<void>;
}

export function ApprovalGateModal({ mission, onClose, onApprove, onRevise, onUndoApply }: Props) {
  const staged = mission?.stagedChanges ?? [];
  const isWaiting = mission?.status === 'waiting_approval';
  const isQuickEdit = mission?.resolvedMode === 'quick_edit';

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(staged.filter((c) => c.status === 'pending').map((c) => c.id)),
  );
  const [activeFileId, setActiveFileId] = useState<string>(staged[0]?.id ?? '');
  const [revisionNote, setRevisionNote] = useState('');
  const [showRevisionInput, setShowRevisionInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedIds(new Set(staged.filter((c) => c.status === 'pending').map((c) => c.id)));
    setActiveFileId(staged[0]?.id ?? '');
    setError(null);
  }, [mission?.id, mission?.status, mission?.revisionCount]);

  const activeChange = staged.find((c) => c.id === activeFileId) ?? staged[0] ?? null;

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const formatApiError = (err: unknown): string => {
    if (err instanceof ApiRequestError && err.conflicts && err.conflicts.length > 0) {
      const details = err.conflicts.map((c) => `${c.relativePath}: ${c.reason}`).join(' | ');
      return `${err.message} (${details})`;
    }
    return err instanceof Error ? err.message : String(err);
  };

  const handleApprove = async (idsToApprove: string[]) => {
    setSubmitting(true);
    setError(null);
    try {
      await onApprove(idsToApprove);
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevise = async () => {
    if (!revisionNote.trim()) {
      setError('Enter brief feedback telling Code Drafter what to revise.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRevise(revisionNote.trim());
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onUndoApply();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Approval Gate Vault"
    >
      <div className="pixel-panel flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--surface-border)] p-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-main)] flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-500" aria-hidden="true" />
              {isQuickEdit ? 'Quick Edit · Lightweight Diff Review' : 'Approval Gate Vault · Stage 5 Workspace Writes'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {mission
                ? `Target folder: ${mission.workspacePath} · Zero bytes touch disk until you approve checked files. Approved writes save a conflict-checked Undo snapshot.`
                : 'No active staged diffs yet. Dispatch a mission from Reception to stage code edits for review.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Approval Vault"
            className="rounded-lg border border-[var(--surface-border)] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {staged.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-xs text-[var(--text-muted)]">
            <p className="text-sm font-medium text-[var(--text-main)]">Approval Vault is Clear</p>
            <p>When Engineering proposes workspace file edits, unified diffs appear here for your per-file review.</p>
          </div>
        ) : (
          <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-12">
            <div className="border-b md:border-b-0 md:border-r border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 md:col-span-4 overflow-y-auto space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] mb-2">
                Staged Files ({staged.length})
              </div>
              {staged.map((chg) => {
                const checked = selectedIds.has(chg.id);
                const isSelected = activeChange?.id === chg.id;
                return (
                  <div
                    key={chg.id}
                    className={`flex items-start gap-2 rounded-lg border p-2 text-xs transition-colors ${
                      isSelected
                        ? 'border-blue-500 bg-blue-500/10'
                        : 'border-[var(--surface-border)] bg-[var(--surface-card)]'
                    }`}
                  >
                    {isWaiting && chg.status === 'pending' && (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleId(chg.id)}
                        aria-label={`Approve ${chg.relativePath}`}
                        className="mt-0.5 accent-blue-600 cursor-pointer"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveFileId(chg.id)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono font-medium text-[var(--text-main)] truncate">
                          {chg.relativePath}
                        </span>
                        <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          {chg.status === 'pending' ? chg.action : chg.status}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[var(--text-muted)] line-clamp-2">{chg.rationale}</p>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col overflow-hidden p-3 md:col-span-8 space-y-2">
              {activeChange && (
                <>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-[var(--text-main)] flex items-center gap-1.5">
                      <FileCode2 className="h-4 w-4 text-blue-500" aria-hidden="true" />
                      {activeChange.relativePath}
                    </span>
                    <span className="text-[var(--text-muted)] truncate">{activeChange.rationale}</span>
                  </div>
                  <pre className="flex-1 overflow-auto rounded-lg border border-[var(--surface-border)] bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                    {activeChange.unifiedDiff.split('\n').map((line, i) => {
                      const cls =
                        line.startsWith('+') && !line.startsWith('+++')
                          ? 'text-emerald-400 bg-emerald-500/10 block'
                          : line.startsWith('-') && !line.startsWith('---')
                          ? 'text-red-400 bg-red-500/10 block'
                          : line.startsWith('@@')
                          ? 'text-cyan-400 block'
                          : 'block';
                      return (
                        <span key={i} className={cls}>
                          {line}
                        </span>
                      );
                    })}
                  </pre>
                </>
              )}
            </div>
          </div>
        )}

        {showRevisionInput && isWaiting && (
          <div className="border-t border-[var(--surface-border)] bg-[var(--surface-bg)] px-4 py-3 space-y-2">
            <label htmlFor="cielRevisionNote" className="block text-xs font-medium text-[var(--text-main)]">
              Revision instructions for Code Drafter:
            </label>
            <div className="flex gap-2">
              <input
                id="cielRevisionNote"
                type="text"
                value={revisionNote}
                onChange={(e) => setRevisionNote(e.target.value)}
                placeholder="e.g., Add JSDoc comments and handle empty input edge cases..."
                className="flex-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-1.5 text-xs text-[var(--text-main)] focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleRevise()}
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Sending…' : 'Send Back to Engineering'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="border-t border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-500 dark:text-red-400">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-3 text-xs">
          <span className="text-[var(--text-muted)]">
            {isWaiting
              ? selectedIds.size === 0
                ? '0 file(s) checked: approving 0 writes zero files and closes cleanly.'
                : `Approving will atomically write ${selectedIds.size} file(s) with pre-write Undo backup.`
              : mission?.hasUndoBackup
              ? 'Recovery snapshot stored. Undo checks each file hash to preserve newer user edits.'
              : 'All file writes require explicit per-file approval.'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {mission?.hasUndoBackup && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleUndo()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 cursor-pointer"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting ? 'Reverting…' : 'Undo Last Apply'}
              </button>
            )}
            {isWaiting && (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowRevisionInput((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-muted)] px-3 py-2 text-xs font-medium text-[var(--text-main)] hover:border-amber-500 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Request Revision
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleApprove([])}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-muted)] px-3 py-2 text-xs font-medium text-[var(--text-main)] hover:border-red-500 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Discard All (0)
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedIds.size === 0}
                  onClick={() => void handleApprove(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {submitting ? 'Writing Files…' : `Approve & Write (${selectedIds.size})`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
