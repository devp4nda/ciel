import { useEffect, useState } from 'react';
import { Archive, CheckCircle2, FileText, Trophy, X } from 'lucide-react';
import { WORKFLOW_MODE_META, type Mission, type OfficeSnapshot } from '@mao/shared';
import { officeApi } from '../api/client';

interface Props {
  completedCount: number;
  onClose: () => void;
}

const TROPHY_TIERS = [
  { min: 1, name: 'Golden Mug Trophy', desc: 'Complete 1 mission' },
  { min: 2, name: 'Sakura Studio Bonsai', desc: 'Complete 2 missions' },
  { min: 3, name: 'Starlight Studio Award', desc: 'Complete 3 missions' },
  { min: 4, name: 'Ciel Crown Plaque', desc: 'Complete 4+ missions' },
];

export function ArchiveOverlay({ completedCount, onClose }: Props) {
  const [missions, setMissions] = useState<OfficeSnapshot['recentMissions']>([]);
  const [selectedMission, setSelectedMission] = useState<Mission | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await officeApi.listMissions();
        if (!mounted) return;
        setMissions(res.missions);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const inspectMission = async (id: string) => {
    setLoadingDetail(true);
    try {
      const full = await officeApi.getMission(id);
      setSelectedMission(full);
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <aside
      aria-label="Mission History Archive Filing Cabinet"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-lg flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">
              Mission History Archive &amp; Trophies
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Browse past missions stored in local SQLite and track studio shelf unlocks.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Mission Archive"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Lounge Trophy Shelf Unlock Progress */}
        <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--text-main)] flex items-center gap-1.5">
              <Trophy className="h-4 w-4 text-amber-500" aria-hidden="true" />
              Rec Room Trophy Shelf
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {completedCount} completed
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {TROPHY_TIERS.map((t) => {
              const unlocked = completedCount >= t.min;
              return (
                <div
                  key={t.name}
                  className={`rounded-lg border px-2 py-1.5 ${
                    unlocked
                      ? 'border-amber-500/60 bg-amber-500/15 text-[var(--text-main)]'
                      : 'border-[var(--surface-border)] bg-[var(--surface-card)]/60 text-[var(--text-muted)] opacity-70'
                  }`}
                >
                  <div className="font-semibold flex items-center gap-1">
                    {unlocked ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : '🔒'}
                    <span className="truncate">{t.name}</span>
                  </div>
                  <div className="text-[10px]">{t.desc}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Past Missions List */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Recorded Missions ({missions.length})
          </div>
          {loading ? (
            <div className="p-4 text-center text-[var(--text-muted)]">Opening archive drawers…</div>
          ) : missions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--surface-border)] p-5 text-center text-[var(--text-muted)]">
              No missions archived yet. Dispatch your first mission from Reception!
            </div>
          ) : (
            <div className="space-y-1.5">
              {missions.map((m) => {
                const isSel = selectedMission?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void inspectMission(m.id)}
                    className={`w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer block ${
                      isSel
                        ? 'border-blue-500 bg-blue-500/15'
                        : 'border-[var(--surface-border)] bg-[var(--surface-bg)] hover:border-blue-500/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-main)] truncate">{m.title}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--text-main)]">
                          {WORKFLOW_MODE_META[m.resolvedMode]?.shortLabel ?? 'Full'}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          {m.status.replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>{m.runtimeMode === 'codex' ? 'Live ChatGPT Plus' : 'Demo Mode'}</span>
                      <span>{new Date(m.createdAt).toLocaleString()}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Mission Transcript & Files Preview */}
        {loadingDetail ? (
          <div className="p-3 text-center text-[var(--text-muted)]">Loading mission dossier…</div>
        ) : (
          selectedMission && (
            <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-main)] flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-blue-500" aria-hidden="true" />
                  Dossier: {selectedMission.title}
                </span>
                <div className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                  <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-[var(--text-main)]">
                    {WORKFLOW_MODE_META[selectedMission.resolvedMode]?.label ?? 'Full 5-Stage'}
                  </span>
                  <span>{selectedMission.stagedChanges.length} file(s)</span>
                </div>
              </div>
              <div className="space-y-1.5">
                {selectedMission.stages
                  .filter((s) => s.output)
                  .map((st) => (
                    <details
                      key={st.stageKey}
                      className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5"
                    >
                      <summary className="cursor-pointer font-semibold text-[var(--text-main)]">
                        {st.label} ({st.status})
                      </summary>
                      <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[10px] text-[var(--text-main)]">
                        {st.output}
                      </pre>
                    </details>
                  ))}
              </div>
            </div>
          )
        )}
      </div>
    </aside>
  );
}
