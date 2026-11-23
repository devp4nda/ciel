import { Activity, X } from 'lucide-react';
import type { FeedEntry } from '@mao/shared';
import type { StationId } from '../office/isometric';

interface Props {
  feed: FeedEntry[];
  onFocusStation: (stationId: StationId) => void;
  onClose: () => void;
}

export function FeedOverlay({ feed, onFocusStation, onClose }: Props) {
  return (
    <aside
      aria-label="Lounge Live Feed Kiosk"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-cyan-500" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">
              Live Feed Kiosk ({feed.length})
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Click any orchestration event to inspect that office station.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Live Feed drawer"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
        {feed.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--surface-border)] p-6 text-center text-[var(--text-muted)]">
            No orchestration events recorded yet. Dispatch a mission from Reception to see live activity.
          </div>
        ) : (
          feed.map((entry) => {
            const levelBorder =
              entry.level === 'success'
                ? 'border-l-emerald-500'
                : entry.level === 'warning'
                ? 'border-l-amber-500'
                : entry.level === 'error'
                ? 'border-l-red-500'
                : 'border-l-blue-500';
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onFocusStation(entry.nodeId as StationId)}
                className={`w-full rounded-lg border border-[var(--surface-border)] border-l-4 ${levelBorder} bg-[var(--surface-bg)] p-2.5 text-left hover:border-blue-500 transition-colors cursor-pointer block`}
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                  <span className="font-semibold text-[var(--text-main)]">{entry.tag}</span>
                  <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                </div>
                <p className="mt-1 text-[var(--text-main)] leading-snug">{entry.message}</p>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
