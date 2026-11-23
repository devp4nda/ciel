import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  LogOut,
  Play,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { AccountProfile, Mission } from '@mao/shared';

interface Props {
  profiles: AccountProfile[];
  activeMission: Mission | null;
  onClose: () => void;
  onActivate: (id: string) => Promise<void>;
  onResumeWithAccount: (missionId: string, profileId: string) => Promise<void>;
  onLogin: (id: string) => Promise<void>;
  onRefresh: (id: string) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
}

export function AccountSwitcherOverlay({
  profiles,
  activeMission,
  onClose,
  onActivate,
  onResumeWithAccount,
  onLogin,
  onRefresh,
  onDisconnect,
}: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDisconnectId, setConfirmDisconnectId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const isLimitPaused = activeMission?.status === 'paused_limit';

  const runAction = async (id: string, fn: () => Promise<void>, okMsg?: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await fn();
      if (okMsg) setFeedback({ type: 'info', text: okMsg });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside
      aria-label="ChatGPT Plus Account Switcher"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">
              ChatGPT Plus Account Switcher
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            One account powers Ciel at a time. Keep backup accounts on standby to switch &amp; resume cleanly on limit.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Account Switcher"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        {isLimitPaused && activeMission && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/60 bg-amber-500/15 p-3 space-y-1.5"
          >
            <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Usage Limit Reached — Mission Paused Safely
            </div>
            <p className="text-[var(--text-main)] leading-snug">
              {activeMission.limitNotice ||
                'Completed stages are saved. Choose a standby account below and click Switch & Resume.'}
            </p>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-lg border px-3 py-2 ${
              feedback.type === 'error'
                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                : 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {profiles.map((prof) => {
          const busy = busyId === prof.id;
          const dotClass =
            prof.colorSlot === 'blue'
              ? 'bg-blue-500'
              : prof.colorSlot === 'emerald'
              ? 'bg-emerald-500'
              : 'bg-amber-500';

          const statusText =
            prof.authStatus === 'authenticated'
              ? 'Signed In'
              : prof.authStatus === 'logging_in'
              ? 'Signing In…'
              : prof.authStatus === 'cooldown'
              ? 'Cooldown'
              : prof.authStatus === 'error'
              ? 'Check Setup'
              : 'Not Signed In';

          const canResumeHere =
            isLimitPaused &&
            activeMission &&
            prof.authStatus !== 'cooldown' &&
            (activeMission.runtimeMode === 'mock' || prof.authStatus === 'authenticated');

          return (
            <div
              key={prof.id}
              className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                prof.isActive
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'border-[var(--surface-border)] bg-[var(--surface-bg)]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`h-2.5 w-2.5 rounded-xs shrink-0 ${dotClass}`} aria-hidden="true" />
                    <span className="font-semibold text-[var(--text-main)]">{prof.label}</span>
                    {prof.isActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ACTIVE
                      </span>
                    ) : (
                      <span className="rounded-full border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        STANDBY
                      </span>
                    )}
                    <span className="rounded border border-[var(--surface-border)] bg-[var(--surface-card)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {statusText}
                    </span>
                  </div>

                  {prof.accountHint && (
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {prof.accountHint}
                    </div>
                  )}
                  {prof.lastError && (
                    <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
                      {prof.lastError}
                    </p>
                  )}
                </div>
                <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                  {prof.usageWindowPercentLeft}%
                </span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className={`h-full rounded-full transition-all ${
                    prof.authStatus === 'cooldown'
                      ? 'bg-red-500'
                      : prof.usageWindowPercentLeft < 20
                      ? 'bg-amber-500'
                      : dotClass
                  }`}
                  style={{ width: `${prof.usageWindowPercentLeft}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {canResumeHere && activeMission ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        prof.id,
                        async () => {
                          await onResumeWithAccount(activeMission.id, prof.id);
                          onClose();
                        },
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Switch &amp; Resume
                  </button>
                ) : !prof.isActive ? (
                  <button
                    type="button"
                    disabled={busy || prof.authStatus === 'cooldown'}
                    onClick={() =>
                      runAction(
                        prof.id,
                        () => onActivate(prof.id),
                        `${prof.label} is now the active studio account.`,
                      )
                    }
                    className="rounded-lg bg-blue-600 px-2.5 py-1.5 font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    Set Active
                  </button>
                ) : null}

                {prof.authStatus !== 'authenticated' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        prof.id,
                        () => onLogin(prof.id),
                        `Browser OAuth launched for ${prof.label}. Complete ChatGPT Plus sign-in in your browser.`,
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign In
                  </button>
                ) : confirmDisconnectId === prof.id ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        runAction(prof.id, async () => {
                          await onDisconnect(prof.id);
                          setConfirmDisconnectId(null);
                        })
                      }
                      className="rounded-lg bg-red-600 px-2.5 py-1.5 font-medium text-white hover:bg-red-500 cursor-pointer"
                    >
                      Confirm Disconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnectId(null)}
                      className="rounded-lg border border-[var(--surface-border)] px-2 py-1.5 text-[var(--text-muted)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDisconnectId(prof.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 text-[var(--text-main)] hover:border-red-500 hover:text-red-500 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Disconnect
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction(prof.id, () => onRefresh(prof.id))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                  title="Verify codex login status"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Verify
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
