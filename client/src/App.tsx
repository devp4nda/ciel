import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Clock,
  Compass,
  MessageSquare,
  Moon,
  Presentation,
  Rocket,
  Server,
  ShieldAlert,
  Sparkles,
  Sun,
  Sunset,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  classifyPrompt,
  DEPARTMENTS,
  WORKFLOW_MODE_META,
  type AccountProfile,
  type FeedEntry,
  type Mission,
  type OfficeEvent,
  type OfficePacketEvent,
  type Project,
  type ProjectDetailResponse,
  type ProjectMessage,
  type RuntimeMode,
  type WorkflowMode,
} from '@mao/shared';
import { ApiRequestError, connectOfficeWebSocket, officeApi } from './api/client';
import { AccountSwitcherOverlay } from './components/AccountSwitcherOverlay';
import { AgentBioOverlay } from './components/AgentBioOverlay';
import { AgentInspector } from './components/AgentInspector';
import { ApprovalGateModal } from './components/ApprovalGateModal';
import { ArchiveOverlay } from './components/ArchiveOverlay';
import { FeedOverlay } from './components/FeedOverlay';
import { MissionComposer } from './components/MissionComposer';
import { ProjectLeadDesk, type DeskLayoutMode } from './components/ProjectLeadDesk';
import { ToolsOverlay } from './components/ToolsOverlay';
import { WhiteboardOverlay } from './components/WhiteboardOverlay';
import { PixelOfficeCanvas } from './office/PixelOfficeCanvas';
import type { StationId } from './office/isometric';
import type { LightingMode } from './office/pixelArt';
import { OfficeSimulation, type SimWorker } from './office/simulation';
import { studioSound } from './office/sound';

type ThemePref = 'day' | 'sunset' | 'night' | 'auto';

const DEFAULT_PROMPT =
  'Analyze this workspace, plan a typed task-queue helper module, and draft the implementation + spec.';

function resolveLighting(pref: ThemePref): LightingMode {
  if (pref !== 'auto') return pref;
  const hour = new Date().getHours();
  if (hour >= 17 && hour < 20) return 'sunset';
  if (hour >= 20 || hour < 6) return 'night';
  return 'day';
}

export default function App() {
  // Default: Daytime Cozy Studio; 1-click cycles Day -> Sunset -> Night -> Auto (Clock)
  const [themePref, setThemePref] = useState<ThemePref>(() => {
    const saved = localStorage.getItem('ciel-theme-v3') as ThemePref | null;
    if (saved === 'day' || saved === 'sunset' || saved === 'night' || saved === 'auto') return saved;
    return 'day';
  });
  const [lighting, setLighting] = useState<LightingMode>(() => resolveLighting(themePref));
  const [sfxMuted, setSfxMuted] = useState<boolean>(() => studioSound.isMuted());

  const simulation = useMemo(() => new OfficeSimulation(), []);
  const [workersSnapshot, setWorkersSnapshot] = useState<SimWorker[]>(() =>
    simulation.workers.map((w) => ({ ...w })),
  );

  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<AccountProfile[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() =>
    localStorage.getItem('ciel-active-project-id'),
  );
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  const [projectDetail, setProjectDetail] = useState<ProjectDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [deskLayout, setDeskLayout] = useState<DeskLayoutMode>(() => {
    const saved = localStorage.getItem('ciel-desk-layout');
    return saved === 'split' || saved === 'focus' || saved === 'studio' ? saved : 'studio';
  });
  const [accountSwitchNotice, setAccountSwitchNotice] = useState<string | null>(null);
  const [activeMission, setActiveMission] = useState<Mission | null>(null);
  const [completedMissionsCount, setCompletedMissionsCount] = useState(0);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [packets, setPackets] = useState<OfficePacketEvent[]>([]);

  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [workspacePath, setWorkspacePath] = useState('');
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('mock');
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>(() => {
    const saved = localStorage.getItem('ciel-workflow-mode') as WorkflowMode | null;
    if (
      saved === 'auto' ||
      saved === 'quick_ask' ||
      saved === 'quick_edit' ||
      saved === 'research_spec' ||
      saved === 'full'
    ) {
      return saved;
    }
    return 'auto';
  });
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickDispatching, setQuickDispatching] = useState(false);
  const [dismissedResultId, setDismissedResultId] = useState<string | null>(null);

  // Active drawer: either a physical room/station OR a specific roaming worker!
  const [openStation, setOpenStation] = useState<StationId | null>(null);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [followWorkerId, setFollowWorkerId] = useState<string | null>(null);
  const [resetViewToken, setResetViewToken] = useState(0);

  // Sync daylight cycle theme classes on <html>
  useEffect(() => {
    const apply = () => {
      const resolved = resolveLighting(themePref);
      setLighting(resolved);
      document.documentElement.classList.toggle('dark', resolved === 'night');
      document.documentElement.classList.toggle('sunset', resolved === 'sunset');
    };
    apply();
    localStorage.setItem('ciel-theme-v3', themePref);
    if (themePref === 'auto') {
      const iv = setInterval(apply, 60_000);
      return () => clearInterval(iv);
    }
  }, [themePref]);

  useEffect(() => {
    localStorage.setItem('ciel-workflow-mode', workflowMode);
  }, [workflowMode]);

  useEffect(() => {
    localStorage.setItem('ciel-desk-layout', deskLayout);
  }, [deskLayout]);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
    if (activeProjectId) {
      localStorage.setItem('ciel-active-project-id', activeProjectId);
    }
  }, [activeProjectId]);

  const loadProjectDetail = useCallback(async (projectId: string) => {
    setDetailLoading(true);
    try {
      const detail = await officeApi.getProjectDetail(projectId);
      setProjectDetail(detail);
      setWorkspacePath(detail.project.workspacePath);
    } catch {
      // Handled gracefully if project was deleted
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeProjectId) return;
    void loadProjectDetail(activeProjectId);
  }, [activeProjectId, loadProjectDetail]);

  const triagePreview = useMemo(() => classifyPrompt(prompt, workflowMode), [prompt, workflowMode]);
  const triagePreviewMeta = WORKFLOW_MODE_META[triagePreview.resolvedMode];

  const cycleTheme = () => {
    studioSound.playClick();
    setThemePref((cur) =>
      cur === 'day' ? 'night' : cur === 'night' ? 'sunset' : cur === 'sunset' ? 'auto' : 'day',
    );
  };

  const toggleSound = () => {
    const next = !sfxMuted;
    setSfxMuted(next);
    studioSound.setMuted(next);
    if (!next) studioSound.playClick();
  };

  const openRoom = useCallback((station: StationId | null) => {
    setSelectedWorkerId(null);
    setOpenStation(station);
  }, []);

  const openWorker = useCallback((workerId: string) => {
    setOpenStation(null);
    setSelectedWorkerId(workerId);
  }, []);

  // Keyboard shortcuts when not typing in inputs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenStation(null);
        setSelectedWorkerId(null);
        setFollowWorkerId(null);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const k = e.key.toLowerCase();
      if (k === 'c') setDeskLayout((cur) => (cur === 'studio' ? 'split' : 'studio'));
      else if (k === 'm') openRoom(openStation === 'reception' ? null : 'reception');
      else if (k === 'a') openRoom(openStation === 'accounts' ? null : 'accounts');
      else if (k === 'w') openRoom(openStation === 'whiteboard' ? null : 'whiteboard');
      else if (k === 'g') openRoom(openStation === 'gate' ? null : 'gate');
      else if (k === 't') openRoom(openStation === 'tools' ? null : 'tools');
      else if (k === 'f') openRoom(openStation === 'kiosk' ? null : 'kiosk');
      else if (k === 'h') openRoom(openStation === 'archive' ? null : 'archive');
      else if (k === 's') toggleSound();
      else if (k === 'r') {
        setFollowWorkerId(null);
        setResetViewToken((n) => n + 1);
      } else if (k === '1') openRoom('dept-strategy');
      else if (k === '2') openRoom('dept-research');
      else if (k === '3') openRoom('dept-engineering');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openStation, openRoom, sfxMuted]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [health, snap] = await Promise.all([officeApi.getHealth(), officeApi.getSnapshot()]);
        if (!mounted) return;
        setWorkspacePath((prev) => prev || health.defaultWorkspacePath);
        setProfiles(snap.profiles);
        setProjects(snap.projects);
        if (snap.projects.length > 0) {
          const savedId = localStorage.getItem('ciel-active-project-id');
          const resolvedId = snap.projects.some((p) => p.id === savedId) ? savedId! : snap.projects[0].id;
          setActiveProjectId(resolvedId);
          const chosen = snap.projects.find((p) => p.id === resolvedId);
          if (chosen) setWorkspacePath(chosen.workspacePath);
        }
        setActiveMission(snap.activeMission);
        setCompletedMissionsCount(snap.completedMissionsCount);
        setFeed(snap.feed);
        const activeProf = snap.profiles.find((p) => p.isActive);
        if (activeProf?.authStatus === 'authenticated') {
          setRuntimeMode('codex');
        }
        setLoading(false);
      } catch (err) {
        if (!mounted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to reach local Ciel office server.');
        setLoading(false);
      }
    })();

    const disconnect = connectOfficeWebSocket(
      (event: OfficeEvent) => {
        if (event.type === 'snapshot') {
          setWorkspacePath((prev) => prev || event.snapshot.defaultWorkspacePath);
          setProfiles(event.snapshot.profiles);
          setProjects(event.snapshot.projects);
          if (event.snapshot.projects.length > 0 && !activeProjectIdRef.current) {
            setActiveProjectId(event.snapshot.projects[0].id);
          }
          setActiveMission(event.snapshot.activeMission);
          setCompletedMissionsCount(event.snapshot.completedMissionsCount);
          setFeed(event.snapshot.feed);
        } else if (event.type === 'profiles.updated') {
          setProfiles(event.profiles);
        } else if (event.type === 'project.updated') {
          setProjects((prev) => {
            const exists = prev.some((p) => p.id === event.project.id);
            const next = exists
              ? prev.map((p) => (p.id === event.project.id ? event.project : p))
              : [event.project, ...prev];
            return next;
          });
          if (activeProjectIdRef.current === event.project.id) {
            void loadProjectDetail(event.project.id);
          }
        } else if (event.type === 'project.deleted') {
          setProjects((prev) => {
            const next = prev.filter((p) => p.id !== event.projectId);
            if (activeProjectIdRef.current === event.projectId && next.length > 0) {
              setActiveProjectId(next[0].id);
            }
            return next;
          });
        } else if (event.type === 'project.message') {
          if (activeProjectIdRef.current === event.projectId) {
            setProjectDetail((prev) => {
              if (!prev || prev.project.id !== event.projectId) return prev;
              const upsert = (list: ProjectMessage[], item: ProjectMessage) => {
                const idx = list.findIndex((m) => m.id === item.id);
                if (idx >= 0) {
                  const copy = [...list];
                  copy[idx] = item;
                  return copy;
                }
                return [...list, item];
              };
              return { ...prev, messages: upsert(prev.messages, event.message) };
            });
          }
        } else if (event.type === 'project.stream') {
          if (activeProjectIdRef.current === event.projectId) {
            setProjectDetail((prev) => {
              if (!prev || prev.project.id !== event.projectId) return prev;
              return {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === event.messageId ? { ...m, content: m.content + event.chunk } : m,
                ),
              };
            });
          }
        } else if (event.type === 'mission.updated') {
          setActiveMission(event.mission);
          if (event.mission.status === 'completed') {
            officeApi
              .listMissions()
              .then((res) => setCompletedMissionsCount(res.completedCount))
              .catch(() => {});
          }
        } else if (event.type === 'agent.stream') {
          setActiveMission((prev) => {
            if (!prev || prev.id !== event.missionId) return prev;
            const nextSubs = prev.subagents.map((s) =>
              s.id === event.agentId
                ? { ...s, streamedOutput: s.streamedOutput + event.chunk, tokensEstimated: event.tokensEstimated }
                : s,
            );
            const targetSub = nextSubs.find((s) => s.id === event.agentId);
            const nextStages = targetSub
              ? prev.stages.map((st) =>
                  st.stageKey === targetSub.stageKey ? { ...st, output: targetSub.streamedOutput } : st,
                )
              : prev.stages;
            return { ...prev, subagents: nextSubs, stages: nextStages };
          });
        } else if (event.type === 'office.packet') {
          setPackets((prev) => [...prev.slice(-24), event.packet]);
        } else if (event.type === 'feed.entry') {
          setFeed((prev) => [event.entry, ...prev].slice(0, 60));
        }
      },
      (connected) => setWsConnected(connected),
    );

    return () => {
      mounted = false;
      disconnect();
    };
  }, []);

  const dispatchMission = async () => {
    setQuickError(null);
    setDismissedResultId(null);
    studioSound.playClick();
    const created = await officeApi.startMission({
      projectId: activeProjectId,
      prompt: prompt.trim(),
      workspacePath: workspacePath.trim(),
      runtimeMode,
      workflowMode,
      webSearchEnabled,
    });
    setActiveMission(created);
  };

  const handleQuickDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickDispatching) return;
    if (!prompt.trim()) {
      openRoom('reception');
      return;
    }
    setQuickDispatching(true);
    try {
      await dispatchMission();
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : String(err));
      openRoom('reception');
    } finally {
      setQuickDispatching(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--surface-bg)] text-sm text-[var(--text-muted)]">
        Entering Ciel Studio…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--surface-bg)] p-6">
        <div className="pixel-panel max-w-md rounded-xl p-5 space-y-3 text-sm">
          <h1 className="font-semibold text-red-500">Ciel Local Server Unavailable</h1>
          <p className="text-xs text-[var(--text-muted)]">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const activeAccount = profiles.find((p) => p.isActive) ?? profiles[0] ?? null;
  const selectedDept = openStation ? DEPARTMENTS.find((d) => d.id === openStation) ?? null : null;
  const selectedWorker = selectedWorkerId
    ? workersSnapshot.find((w) => w.id === selectedWorkerId) ?? null
    : null;
  const missionBusy = activeMission?.status === 'running' || activeMission?.status === 'paused';

  const ThemeIcon =
    themePref === 'auto' ? Clock : lighting === 'night' ? Moon : lighting === 'sunset' ? Sunset : Sun;
  const themeLabel =
    themePref === 'auto'
      ? 'Auto'
      : lighting === 'night'
      ? 'Night'
      : lighting === 'sunset'
      ? 'Sunset'
      : 'Day';

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      {/* 1. Full-Viewport 6-Room Stardew x Kairosoft Living Studio */}
      <PixelOfficeCanvas
        simulation={simulation}
        profiles={profiles}
        mission={activeMission}
        completedMissionsCount={completedMissionsCount}
        feed={feed}
        webSearchEnabled={webSearchEnabled}
        selectedStationId={openStation}
        selectedWorkerId={selectedWorkerId}
        followWorkerId={followWorkerId}
        onStopFollow={() => setFollowWorkerId(null)}
        onSelectStation={(id) => openRoom(openStation === id ? null : id)}
        onSelectWorker={(id) => openWorker(id)}
        onWorkerSnapshot={setWorkersSnapshot}
        incomingPackets={packets}
        lighting={lighting}
        resetViewToken={resetViewToken}
      />

      {/* 2. Top Minimal Floating HUD */}
      <header className="pointer-events-none fixed left-4 right-4 top-3 z-30 flex flex-wrap items-center justify-between gap-2">
        <div className="pixel-pill pointer-events-auto flex items-center gap-2 rounded-xl px-3 py-1.5 backdrop-blur-xs">
          <button
            type="button"
            onClick={() => openWorker('worker-ciel')}
            title="Inspect Ciel (Studio Overseer)"
            className="flex items-center gap-2 cursor-pointer"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-xs">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <h1 className="text-sm font-bold tracking-tight text-[var(--text-main)]">Ciel</h1>
          </button>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${
              wsConnected
                ? 'border-emerald-600/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                : 'border-amber-600/40 bg-amber-500/15 text-amber-700 dark:text-amber-400'
            }`}
          >
            {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {wsConnected ? 'Live' : 'Offline'}
          </span>

          <button
            type="button"
            onClick={() => openRoom(openStation === 'accounts' ? null : 'accounts')}
            title="Switch Active ChatGPT Plus Account [A]"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
              activeAccount?.authStatus === 'cooldown' || activeMission?.status === 'paused_limit'
                ? 'border-amber-500 bg-amber-500/20 text-amber-800 dark:text-amber-300'
                : openStation === 'accounts'
                ? 'border-blue-500 bg-blue-600 text-white'
                : 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-main)] hover:border-blue-500'
            }`}
          >
            <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[120px]">
              {activeAccount ? activeAccount.label.replace('ChatGPT ', '') : 'Account'}
            </span>
            <span className="font-mono text-[10px] opacity-80">
              {activeAccount?.authStatus === 'cooldown'
                ? 'Limit!'
                : activeAccount?.authStatus === 'authenticated'
                ? `${activeAccount.usageWindowPercentLeft}%`
                : 'Demo'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDeskLayout((cur) => (cur === 'studio' ? 'split' : 'studio'))}
            title="Toggle Ciel Project Lead Desk [C]"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
              deskLayout !== 'studio'
                ? 'border-cyan-500 bg-cyan-600 text-white'
                : 'border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-main)] hover:border-cyan-500'
            }`}
          >
            <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[130px]">
              {projects.find((p) => p.id === activeProjectId)?.name ?? 'Lead Desk'}
            </span>
          </button>
        </div>

        {/* Top-Right Compact Keyboard-Accessible Studio Dock */}
        <nav
          aria-label="Ciel Studio Stations"
          className="pixel-pill pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl p-1 backdrop-blur-xs text-xs"
        >
          <button
            type="button"
            onClick={() => openRoom(openStation === 'reception' ? null : 'reception')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium cursor-pointer transition-colors ${
              openStation === 'reception'
                ? 'bg-cyan-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="Reception Lobby — Mission Brief & Workspace [M]"
          >
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Mission</span>
          </button>

          <button
            type="button"
            onClick={() => openRoom(openStation === 'whiteboard' ? null : 'whiteboard')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium cursor-pointer transition-colors ${
              openStation === 'whiteboard'
                ? 'bg-blue-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="War Room Corkboard [W]"
          >
            <Presentation className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Board</span>
          </button>

          {DEPARTMENTS.map((dept, idx) => {
            const dot =
              dept.colorSlot === 'blue'
                ? 'bg-blue-500'
                : dept.colorSlot === 'emerald'
                ? 'bg-emerald-500'
                : 'bg-amber-500';
            const active = openStation === dept.id;
            return (
              <button
                key={dept.id}
                type="button"
                onClick={() => openRoom(openStation === dept.id ? null : dept.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
                }`}
                title={`${dept.name} [${idx + 1}]`}
              >
                <span className={`h-2 w-2 rounded-xs ${active ? 'bg-white' : dot}`} aria-hidden="true" />
                {dept.shortLabel.slice(0, 3)}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => openRoom(openStation === 'tools' ? null : 'tools')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 cursor-pointer transition-colors ${
              openStation === 'tools'
                ? 'bg-purple-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="Server & Tools Room [T]"
          >
            <Server className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => openRoom(openStation === 'archive' ? null : 'archive')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 cursor-pointer transition-colors ${
              openStation === 'archive'
                ? 'bg-amber-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="Mission History Archive & Trophies [H]"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => openRoom(openStation === 'kiosk' ? null : 'kiosk')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 cursor-pointer transition-colors ${
              openStation === 'kiosk'
                ? 'bg-cyan-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="Rec Room & Live Feed Kiosk [F]"
          >
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => openRoom(openStation === 'gate' ? null : 'gate')}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 cursor-pointer transition-colors ${
              activeMission?.status === 'waiting_approval'
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : openStation === 'gate'
                ? 'bg-amber-600 text-white'
                : 'text-[var(--text-main)] hover:bg-[var(--surface-muted)]'
            }`}
            title="Approval Gate Vault [G]"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Gate</span>
          </button>

          <span className="mx-0.5 h-4 w-px bg-[var(--surface-border)]" aria-hidden="true" />

          <button
            type="button"
            onClick={toggleSound}
            aria-label={sfxMuted ? 'Unmute cozy 16-bit sounds' : 'Mute cozy 16-bit sounds'}
            title={sfxMuted ? 'Unmute Cozy SFX [S]' : 'Mute Cozy SFX [S]'}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            {sfxMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setFollowWorkerId(null);
              setResetViewToken((n) => n + 1);
            }}
            aria-label="Reset camera view"
            title="Reset Camera View [R]"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Lighting mode: ${themeLabel}. Click to switch between Day, Night, Sunset, and Auto.`}
            title="Cycle Studio Daylight: Day → Night → Sunset → Auto"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-main)] hover:bg-[var(--surface-muted)] cursor-pointer"
          >
            <ThemeIcon
              className={`h-3.5 w-3.5 ${
                lighting === 'night'
                  ? 'text-indigo-400'
                  : lighting === 'sunset'
                  ? 'text-orange-500'
                  : 'text-amber-500'
              }`}
              aria-hidden="true"
            />
            <span className="hidden lg:inline">{themeLabel}</span>
          </button>
        </nav>
      </header>

      {/* 2b. Account-Switch Context Continuity Confirmation */}
      {accountSwitchNotice && (
        <div
          role="status"
          className="pixel-pill fixed left-1/2 top-14 z-30 -translate-x-1/2 flex items-center gap-2 rounded-xl border-emerald-500/60 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-medium text-[var(--text-main)]"
        >
          <span>{accountSwitchNotice}</span>
          <button
            type="button"
            onClick={() => setAccountSwitchNotice(null)}
            aria-label="Dismiss account switch notice"
            className="rounded px-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* 2c. Continuous Project Lead Desk (Studio | Split | Focus) */}
      <ProjectLeadDesk
        layout={deskLayout}
        onChangeLayout={setDeskLayout}
        projects={projects}
        activeProjectId={activeProjectId}
        projectDetail={projectDetail}
        detailLoading={detailLoading}
        onSelectProject={(id) => {
          setActiveProjectId(id);
          const proj = projects.find((p) => p.id === id);
          if (proj) setWorkspacePath(proj.workspacePath);
        }}
        onCreateProject={async (req) => {
          const created = await officeApi.createProject(req);
          setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          setActiveProjectId(created.id);
          setWorkspacePath(created.workspacePath);
        }}
        onDeleteProject={async (id) => {
          const res = await officeApi.deleteProject(id);
          setProjects(res.remainingProjects);
          if (res.remainingProjects.length > 0) {
            setActiveProjectId(res.remainingProjects[0].id);
            setWorkspacePath(res.remainingProjects[0].workspacePath);
          }
        }}
        onSaveContext={async (id, patch) => {
          const updated = await officeApi.updateProjectContext(id, patch);
          setProjectDetail((prev) =>
            prev && prev.project.id === id
              ? { ...prev, project: updated.project, contextPreview: updated.contextPreview }
              : prev,
          );
        }}
        onSendMessage={async (projId, content, mode, rtMode, search) => {
          const res = await officeApi.sendProjectMessage(projId, {
            content,
            leadMode: mode,
            runtimeMode: rtMode,
            webSearchEnabled: search,
          });
          if (res.mission) setActiveMission(res.mission);
          setProjectDetail((prev) => {
            if (!prev || prev.project.id !== projId) return prev;
            const upsert = (list: ProjectMessage[], item: ProjectMessage) => {
              const idx = list.findIndex((m) => m.id === item.id);
              if (idx >= 0) {
                const copy = [...list];
                copy[idx] = item;
                return copy;
              }
              return [...list, item];
            };
            let nextMsgs = upsert(prev.messages, res.userMessage);
            nextMsgs = upsert(nextMsgs, res.assistantMessage);
            return { ...prev, messages: nextMsgs };
          });
        }}
        onCancelTurn={async (projId) => {
          await officeApi.cancelProjectTurn(projId);
        }}
        onValidateWorkspace={(dir) => officeApi.validateWorkspace(dir)}
        activeAccount={activeAccount}
        activeMission={activeMission}
        runtimeMode={runtimeMode}
        onRuntimeModeChange={setRuntimeMode}
        webSearchEnabled={webSearchEnabled}
        onWebSearchChange={setWebSearchEnabled}
        onOpenAccounts={() => openRoom('accounts')}
        onOpenGate={() => openRoom('gate')}
        onOpenWhiteboard={() => openRoom('whiteboard')}
      />

      {/* 3. Bottom-Center Floating Action & Recovery Dock */}
      <div className="pointer-events-none fixed bottom-3 left-4 right-4 z-20 flex flex-col items-center gap-2">
        {activeMission?.status === 'paused_limit' && openStation !== 'accounts' && (
          <button
            type="button"
            onClick={() => openRoom('accounts')}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border-2 border-amber-700 bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-xl hover:bg-amber-300 cursor-pointer"
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Usage Limit Paused — Completed Stages Saved (Open Profile to Resume)
          </button>
        )}

        {activeMission?.status === 'waiting_approval' && openStation !== 'gate' && (
          <button
            type="button"
            onClick={() => openRoom('gate')}
            className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border-2 border-amber-700 bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-xl hover:bg-amber-300 cursor-pointer"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            {activeMission.resolvedMode === 'quick_edit'
              ? `Quick Edit Diff Review — Review & Approve ${activeMission.stagedChanges.length} File(s)`
              : `Stage 5 Paused at Approval Gate — Review & Approve ${activeMission.stagedChanges.length} Staged File(s)`}
          </button>
        )}

        {activeMission?.hasUndoBackup && openStation !== 'gate' && (
          <div className="pixel-pill pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs">
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              Approved edits written to workspace ({activeMission.stagedChanges.filter((c) => c.status === 'applied').length} file(s)).
            </span>
            <button
              type="button"
              onClick={() => openRoom('whiteboard')}
              className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-0.5 font-medium text-[var(--text-main)] hover:border-blue-500 cursor-pointer"
            >
              View Output
            </button>
            <button
              type="button"
              onClick={async () => {
                setQuickError(null);
                try {
                  const res = await officeApi.undoMissionApply(activeMission.id);
                  setActiveMission(res.mission);
                } catch (err) {
                  if (err instanceof ApiRequestError && err.conflicts?.length) {
                    setQuickError(
                      `${err.message} (${err.conflicts.map((c) => c.relativePath).join(', ')})`,
                    );
                  } else {
                    setQuickError(err instanceof Error ? err.message : String(err));
                  }
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-0.5 font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/30 cursor-pointer"
            >
              <Undo2 className="h-3 w-3" aria-hidden="true" />
              Undo Apply
            </button>
          </div>
        )}

        {activeMission?.status === 'completed' &&
          !activeMission.hasUndoBackup &&
          (activeMission.resolvedMode === 'quick_ask' || activeMission.resolvedMode === 'research_spec') &&
          dismissedResultId !== activeMission.id &&
          openStation !== 'whiteboard' && (
            <div className="pixel-pill pointer-events-auto flex items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs">
              <span className="font-medium text-cyan-700 dark:text-cyan-300">
                {WORKFLOW_MODE_META[activeMission.resolvedMode].label} ready
              </span>
              <button
                type="button"
                onClick={() => openRoom('whiteboard')}
                className="rounded-lg bg-cyan-600 px-2.5 py-0.5 font-semibold text-white hover:bg-cyan-500 cursor-pointer"
              >
                View Answer
              </button>
              <button
                type="button"
                onClick={() => setDismissedResultId(activeMission.id)}
                aria-label="Dismiss answer notification"
                className="rounded px-1 text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

        {workflowMode === 'auto' && prompt.trim().length > 0 && !missionBusy && (
          <div className="pixel-pill pointer-events-auto inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[10px]">
            <Sparkles className="h-3 w-3 text-amber-500" aria-hidden="true" />
            <span className="text-[var(--text-muted)]">Ciel Auto →</span>
            <span
              className={`font-semibold ${
                triagePreview.autoApplyEdits ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--text-main)]'
              }`}
            >
              {triagePreviewMeta.label} ({triagePreviewMeta.stageCountLabel})
            </span>
          </div>
        )}

        <form
          onSubmit={handleQuickDispatch}
          className="pixel-pill pointer-events-auto flex w-full max-w-2xl items-center gap-2 rounded-xl px-3 py-1.5 backdrop-blur-xs text-xs"
        >
          <button
            type="button"
            onClick={() => openRoom('reception')}
            className="shrink-0 rounded-lg bg-[var(--surface-muted)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--text-main)] hover:opacity-85 cursor-pointer"
            title="Open Reception Lobby for folder & runtime options"
          >
            {runtimeMode === 'codex' ? 'Plus' : 'Demo'}
          </button>
          <select
            aria-label="Workflow mode"
            value={workflowMode}
            onChange={(e) => setWorkflowMode(e.target.value as WorkflowMode)}
            title="Choose workflow mode (Auto lets Ciel decide automatically)"
            className="shrink-0 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2 py-1 font-mono text-[11px] font-medium text-[var(--text-main)] focus:outline-none cursor-pointer"
          >
            <option value="auto">Auto</option>
            <option value="quick_ask">Ask</option>
            <option value="quick_edit">Edit</option>
            <option value="research_spec">Plan</option>
            <option value="full">Full</option>
          </select>
          <input
            type="text"
            aria-label="Quick mission brief"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Give Ciel a mission, click any roaming worker, or pet Mochi the cat…"
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-main)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={quickDispatching || missionBusy}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
          >
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            {missionBusy ? 'Running…' : 'Dispatch'}
          </button>
        </form>

        {quickError && (
          <div role="alert" className="pixel-pill pointer-events-auto rounded-lg px-3 py-1 text-[11px] text-red-600 dark:text-red-400">
            {quickError}
          </div>
        )}
      </div>

      {/* 4. Floating Diegetic Drawers (Rooms + Worker Personas + Mission Archive) */}
      {selectedWorker && (
        <AgentBioOverlay
          worker={selectedWorker}
          allWorkers={workersSnapshot}
          mission={activeMission}
          lighting={lighting}
          isFollowing={followWorkerId === selectedWorker.id}
          onToggleFollow={() =>
            setFollowWorkerId((cur) => (cur === selectedWorker.id ? null : selectedWorker.id))
          }
          onSelectWorker={(id) => setSelectedWorkerId(id)}
          onCommandWorker={(workerId, cmd) => simulation.commandWorker(workerId, cmd)}
          onClose={() => {
            setSelectedWorkerId(null);
            setFollowWorkerId(null);
          }}
        />
      )}

      {openStation === 'accounts' && (
        <AccountSwitcherOverlay
          profiles={profiles}
          activeMission={activeMission}
          onClose={() => setOpenStation(null)}
          onActivate={async (id) => {
            const activated = await officeApi.activateProfile(id);
            const activeProjName = projects.find((p) => p.id === activeProjectId)?.name;
            setAccountSwitchNotice(
              activeProjName
                ? `Switched to ${activated.label} — "${activeProjName}" Context Pack preserved.`
                : `Switched to ${activated.label} — active project context preserved.`,
            );
            setTimeout(() => setAccountSwitchNotice(null), 5000);
          }}
          onResumeAfterLimit={async (missionId) => {
            const updated = await officeApi.resumeMissionAfterLimit(missionId);
            setActiveMission(updated);
          }}
          onLogin={async (id) => {
            await officeApi.loginProfile(id);
          }}
          onRefresh={async (id) => {
            await officeApi.refreshProfile(id);
          }}
          onDisconnect={async (id) => {
            await officeApi.disconnectProfile(id);
          }}
        />
      )}

      {openStation === 'archive' && (
        <ArchiveOverlay
          completedCount={completedMissionsCount}
          onClose={() => setOpenStation(null)}
        />
      )}

      {openStation === 'reception' && (
        <MissionComposer
          activeMission={activeMission}
          prompt={prompt}
          onPromptChange={setPrompt}
          workspacePath={workspacePath}
          onWorkspacePathChange={setWorkspacePath}
          runtimeMode={runtimeMode}
          onRuntimeModeChange={setRuntimeMode}
          workflowMode={workflowMode}
          onWorkflowModeChange={setWorkflowMode}
          webSearchEnabled={webSearchEnabled}
          onWebSearchChange={setWebSearchEnabled}
          onStartMission={dispatchMission}
          onPause={async () => setActiveMission(await officeApi.pauseMission())}
          onResume={async () => setActiveMission(await officeApi.resumeMission())}
          onCancel={async () => setActiveMission(await officeApi.cancelMission())}
          onValidateWorkspace={(dir) => officeApi.validateWorkspace(dir)}
          onClose={() => setOpenStation(null)}
        />
      )}

      {selectedDept && (
        <AgentInspector
          department={selectedDept}
          activeAccount={activeAccount}
          mission={activeMission}
          onOpenAccounts={() => openRoom('accounts')}
          onClose={() => setOpenStation(null)}
        />
      )}

      {openStation === 'whiteboard' && (
        <WhiteboardOverlay
          mission={activeMission}
          profiles={profiles}
          onClose={() => setOpenStation(null)}
          onOpenGate={() => openRoom('gate')}
          onOpenAccounts={() => openRoom('accounts')}
        />
      )}

      {openStation === 'tools' && (
        <ToolsOverlay
          workspacePath={workspacePath}
          webSearchEnabled={webSearchEnabled}
          onWebSearchChange={setWebSearchEnabled}
          onOpenReception={() => openRoom('reception')}
          onClose={() => setOpenStation(null)}
        />
      )}

      {openStation === 'kiosk' && (
        <FeedOverlay
          feed={feed}
          onFocusStation={(id) => openRoom(id)}
          onClose={() => setOpenStation(null)}
        />
      )}

      {openStation === 'gate' && (
        <ApprovalGateModal
          mission={activeMission}
          onClose={() => setOpenStation(null)}
          onApprove={async (approvedChangeIds) => {
            if (!activeMission) return;
            const updated = await officeApi.submitApproval(activeMission.id, {
              decision: 'approve',
              approvedChangeIds,
            });
            setActiveMission(updated);
          }}
          onRevise={async (feedback) => {
            if (!activeMission) return;
            const updated = await officeApi.submitApproval(activeMission.id, {
              decision: 'revise',
              feedback,
            });
            setActiveMission(updated);
          }}
          onUndoApply={async () => {
            if (!activeMission) return;
            const res = await officeApi.undoMissionApply(activeMission.id);
            setActiveMission(res.mission);
          }}
        />
      )}
    </div>
  );
}
