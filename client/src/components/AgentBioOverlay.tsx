import { useEffect, useRef } from 'react';
import { Coffee, Crown, Eye, EyeOff, Laptop, Sparkles, X } from 'lucide-react';
import { DEPARTMENTS, type Mission } from '@mao/shared';
import { createStudioSpriteAtlas, type LightingMode } from '../office/pixelArt';
import type { SimWorker } from '../office/simulation';

interface Props {
  worker: SimWorker;
  allWorkers: SimWorker[];
  mission: Mission | null;
  lighting: LightingMode;
  isFollowing: boolean;
  onToggleFollow: () => void;
  onSelectWorker: (id: string) => void;
  onCommandWorker: (workerId: string, cmd: 'coffee' | 'ping_pong' | 'desk') => void;
  onClose: () => void;
}

export function AgentBioOverlay({
  worker,
  allWorkers,
  mission,
  lighting,
  isFollowing,
  onToggleFollow,
  onSelectWorker,
  onCommandWorker,
  onClose,
}: Props) {
  const portraitRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = portraitRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const atlas = createStudioSpriteAtlas(lighting);
    const spr = atlas.getCharacter(worker.id, worker.persona.shirtColor, worker.persona.hairColor, {
      isLead: worker.persona.isLead,
      isOverseer: worker.persona.isOverseer,
      hasGlasses: worker.persona.hasGlasses,
      frame: 'idle',
      outline: lighting === 'night' ? '#14111c' : '#3d2518',
    });
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(spr, 8, 2, 48, 60);
  }, [worker.id, worker.persona, lighting]);

  const dept =
    worker.persona.departmentId === 'overseer'
      ? null
      : DEPARTMENTS.find((d) => d.id === worker.persona.departmentId) ?? null;

  const relatedStage =
    mission && worker.persona.stageKeys.length > 0
      ? mission.stages.find((s) => worker.persona.stageKeys.includes(s.stageKey) && s.output)
      : null;

  return (
    <aside
      aria-label={`${worker.persona.name} Persona Card`}
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      {/* Quick Roster Switcher Strip */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5">
        {allWorkers.map((w) => {
          const active = w.id === worker.id;
          return (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelectWorker(w.id)}
              className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              {w.persona.isOverseer ? '★ ' : ''}
              {w.persona.name}
            </button>
          );
        })}
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--surface-border)] px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-16 w-16 shrink-0 rounded-xl border-2 border-[var(--surface-border)] bg-[var(--surface-bg)] flex items-center justify-center overflow-hidden">
            <canvas ref={portraitRef} width={64} height={64} className="pixel-canvas h-16 w-16" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-base font-bold text-[var(--text-main)]">{worker.persona.name}</h2>
              {worker.persona.isOverseer ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-950">
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  OVERSEER
                </span>
              ) : (
                <span className="rounded-full border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  {dept?.shortLabel ?? 'STUDIO'}
                </span>
              )}
            </div>
            <div className="text-xs font-medium text-[var(--text-muted)] truncate">
              {worker.persona.title}
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {worker.persona.traits.map((tr) => (
                <span
                  key={tr}
                  className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-main)]"
                >
                  {tr}
                </span>
              ))}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close worker card"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
        {/* Live Activity & Follow Camera */}
        <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-main)] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              {worker.activityLabel}
            </span>
            <button
              type="button"
              onClick={onToggleFollow}
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                isFollowing
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-main)] hover:border-blue-500'
              }`}
            >
              {isFollowing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {isFollowing ? 'Following' : 'Follow Cam'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                <span>Mood</span>
                <span className="font-mono tabular-nums">{Math.round(worker.mood)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.round(worker.mood)}%` }} />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                <span>Energy</span>
                <span className="font-mono tabular-nums">{Math.round(worker.energy)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.round(worker.energy)}%` }} />
              </div>
            </div>
          </div>

          {/* Direct Fun Worker Commands */}
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--surface-border)]">
            <button
              type="button"
              disabled={Boolean(worker.missionWorkingStage)}
              onClick={() => onCommandWorker(worker.id, 'coffee')}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] hover:border-amber-500 disabled:opacity-45 cursor-pointer"
            >
              <Coffee className="h-3 w-3 text-amber-600" aria-hidden="true" />
              Coffee Break
            </button>
            <button
              type="button"
              disabled={Boolean(worker.missionWorkingStage)}
              onClick={() => onCommandWorker(worker.id, 'ping_pong')}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] hover:border-emerald-500 disabled:opacity-45 cursor-pointer"
            >
              🏓 Ping-Pong
            </button>
            <button
              type="button"
              onClick={() => onCommandWorker(worker.id, 'desk')}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
            >
              <Laptop className="h-3 w-3 text-blue-500" aria-hidden="true" />
              Call to Desk
            </button>
          </div>
        </div>

        {/* Persona Bio & Latest Quote */}
        <div className="rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 space-y-2">
          <p className="text-[var(--text-main)] leading-relaxed">{worker.persona.bio}</p>
          <div className="text-[11px] text-[var(--text-muted)]">
            <strong className="text-[var(--text-main)]">Favorite spot:</strong> {worker.persona.favoriteSpot}
          </div>
          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 italic text-[var(--text-main)]">
            &ldquo;{worker.speechText ?? worker.lastBanter}&rdquo;
          </div>
        </div>

        {/* Live Mission Output (if worker owns an active/completed stage) */}
        {relatedStage && (
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Recent Work ({relatedStage.label})
            </div>
            <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2.5 font-mono text-[11px] text-[var(--text-main)]">
              {relatedStage.output}
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}
