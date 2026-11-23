import { useEffect, useState } from 'react';
import { FolderTree, Globe, RefreshCw, X } from 'lucide-react';
import { officeApi } from '../api/client';

interface Props {
  workspacePath: string;
  webSearchEnabled: boolean;
  onWebSearchChange: (val: boolean) => void;
  onOpenReception: () => void;
  onClose: () => void;
}

export function ToolsOverlay({
  workspacePath,
  webSearchEnabled,
  onWebSearchChange,
  onOpenReception,
  onClose,
}: Props) {
  const [entries, setEntries] = useState<string[]>([]);
  const [resolved, setResolved] = useState<string>(workspacePath);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTree = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await officeApi.getWorkspaceTree(workspacePath);
      setResolved(res.resolved);
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setEntries([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTree();
  }, [workspacePath]);

  return (
    <aside
      aria-label="Tools & Web Server Rack"
      className="pixel-panel fixed right-4 top-16 bottom-16 z-30 flex w-[calc(100vw-2rem)] max-w-md flex-col rounded-xl overflow-hidden"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--surface-border)] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-xs bg-purple-500" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-main)]">Tools &amp; Web Server Rack</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Shared Stage 2 Web Search and scoped read-only workspace inspection.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Tools Rack drawer"
          className="rounded-lg border border-[var(--surface-border)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        <label className="flex items-center justify-between gap-2 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 cursor-pointer">
          <div className="flex items-center gap-2.5">
            <Globe
              className={`h-5 w-5 ${webSearchEnabled ? 'text-emerald-500' : 'text-[var(--text-muted)]'}`}
              aria-hidden="true"
            />
            <div>
              <div className="font-semibold text-[var(--text-main)]">Stage 2 Web Search</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {webSearchEnabled
                  ? 'Active — Research subagents may query live web docs.'
                  : 'Disabled — Research stays strictly inside local files.'}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={webSearchEnabled}
            onChange={(e) => onWebSearchChange(e.target.checked)}
            className="h-4 w-4 accent-purple-500 cursor-pointer"
          />
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-main)]">
              <FolderTree className="h-4 w-4 text-purple-500" aria-hidden="true" />
              Scoped Workspace Tree (Read-Only)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenReception}
                className="rounded border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-1 text-[11px] text-[var(--text-main)] hover:border-cyan-500 cursor-pointer"
              >
                Change Folder
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadTree()}
                className="rounded border border-[var(--surface-border)] bg-[var(--surface-bg)] p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                aria-label="Refresh workspace tree"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-muted)] truncate" title={resolved}>
            {resolved}
          </div>

          {error ? (
            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-red-400">
              {error}
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--surface-border)] p-4 text-center text-[var(--text-muted)]">
              Directory is currently empty.
            </div>
          ) : (
            <ul className="max-h-72 overflow-y-auto rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] p-2 font-mono text-[11px] space-y-0.5">
              {entries.map((entry) => (
                <li
                  key={entry}
                  className={`truncate px-1.5 py-0.5 rounded ${
                    entry.endsWith('/') ? 'text-blue-400 font-semibold' : 'text-[var(--text-main)]'
                  }`}
                >
                  {entry}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
