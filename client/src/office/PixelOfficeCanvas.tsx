import { useEffect, useRef, useState } from 'react';
import type { AccountProfile, FeedEntry, Mission, OfficePacketEvent } from '@mao/shared';
import {
  computeFitCamera,
  getNodeAnchor,
  getTargetTooltip,
  hitTestIsoWorld,
  isoProject,
  renderIsoOffice,
  type CameraTransform,
  type FloatingPopup,
  type HitTarget,
  type StationId,
  type VisualPacket,
  type VisualSparkle,
} from './isometric';
import type { LightingMode } from './pixelArt';
import type { OfficeSimulation, SimWorker } from './simulation';
import { studioSound } from './sound';

interface Props {
  simulation: OfficeSimulation;
  profiles: AccountProfile[];
  mission: Mission | null;
  completedMissionsCount: number;
  feed: FeedEntry[];
  webSearchEnabled: boolean;
  selectedStationId: StationId | null;
  selectedWorkerId: string | null;
  followWorkerId: string | null;
  onStopFollow: () => void;
  onSelectStation: (stationId: StationId) => void;
  onSelectWorker: (workerId: string) => void;
  onWorkerSnapshot: (workers: SimWorker[]) => void;
  incomingPackets: OfficePacketEvent[];
  lighting: LightingMode;
  resetViewToken: number;
}

export function PixelOfficeCanvas({
  simulation,
  profiles,
  mission,
  completedMissionsCount,
  feed,
  webSearchEnabled,
  selectedStationId,
  selectedWorkerId,
  followWorkerId,
  onStopFollow,
  onSelectStation,
  onSelectWorker,
  onWorkerSnapshot,
  incomingPackets,
  lighting,
  resetViewToken,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [hoveredTarget, setHoveredTarget] = useState<HitTarget | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const stateRef = useRef({
    profiles,
    mission,
    completedMissionsCount,
    feed,
    webSearchEnabled,
    selectedStationId,
    selectedWorkerId,
    followWorkerId,
    hoveredTarget,
    lighting,
    viewportW: window.innerWidth,
    viewportH: window.innerHeight,
    camera: computeFitCamera(window.innerWidth, window.innerHeight),
    hasUserMovedCamera: false,
    packets: [] as VisualPacket[],
    sparkles: [] as VisualSparkle[],
    popups: [] as FloatingPopup[],
    seenPacketIds: new Set<string>(),
    seenCompletedStages: new Set<string>(),
    lastMissionStatus: null as string | null,
    lastAnnouncedMissionId: null as string | null,
    popupCooldown: 0,
    snapshotTimer: 0,
    dragStart: null as { x: number; y: number; origX: number; origY: number; moved: boolean } | null,
  });

  stateRef.current.profiles = profiles;
  stateRef.current.mission = mission;
  stateRef.current.completedMissionsCount = completedMissionsCount;
  stateRef.current.feed = feed;
  stateRef.current.webSearchEnabled = webSearchEnabled;
  stateRef.current.selectedStationId = selectedStationId;
  stateRef.current.selectedWorkerId = selectedWorkerId;
  stateRef.current.followWorkerId = followWorkerId;
  stateRef.current.hoveredTarget = hoveredTarget;
  stateRef.current.lighting = lighting;

  useEffect(() => {
    const st = stateRef.current;
    st.hasUserMovedCamera = false;
    st.camera = computeFitCamera(st.viewportW, st.viewportH);
  }, [resetViewToken]);

  // Enqueue arriving backend packets + Kairosoft pop-ups
  useEffect(() => {
    const st = stateRef.current;
    for (const p of incomingPackets) {
      if (st.seenPacketIds.has(p.id)) continue;
      st.seenPacketIds.add(p.id);
      const from = getNodeAnchor(p.fromNodeId);
      const to = getNodeAnchor(p.toNodeId);
      st.packets.push({
        id: p.id,
        fgx: from.gx,
        fgy: from.gy,
        tgx: to.gx,
        tgy: to.gy,
        t: 0,
        dur: p.kind === 'handoff' ? 1.15 : 0.85,
        kind: p.kind,
        label: p.label,
      });

      const pt = isoProject(to.gx, to.gy, 16);
      const col = p.kind === 'handoff' ? '#b478f7' : p.kind === 'return' ? '#42c97b' : '#f4b03e';
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * 2 * i) / 8 + Math.random() * 0.4;
        st.sparkles.push({
          x: pt.x,
          y: pt.y,
          vx: Math.cos(ang) * 20,
          vy: Math.sin(ang) * 20,
          life: 0.55,
          max: 0.55,
          color: col,
        });
      }

      const popLabel =
        p.kind === 'tool'
          ? webSearchEnabled
            ? 'WEB!'
            : 'SCAN!'
          : p.kind === 'handoff'
          ? 'HANDOFF!'
          : p.kind === 'approval'
          ? 'REVIEW!'
          : p.kind === 'return'
          ? 'SAVED!'
          : 'START!';
      st.popups.push({
        id: `pop-${p.id}`,
        gx: to.gx + 0.4,
        gy: to.gy + 0.4,
        gz: 24,
        text: popLabel,
        bg: p.kind === 'handoff' ? '#f3e8ff' : p.kind === 'return' ? '#dcfce7' : '#fef3c7',
        fg: '#3a2416',
        life: 1.5,
        maxLife: 1.5,
      });
    }
  }, [incomingPackets, webSearchEnabled]);

  // Stage completion chimes, Ciel triage callout & Approval Bell SFX
  useEffect(() => {
    if (!mission) return;
    const st = stateRef.current;

    if (mission.status === 'running' && st.lastAnnouncedMissionId !== mission.id) {
      st.lastAnnouncedMissionId = mission.id;
      simulation.announceTriage(mission);
    }

    for (const stage of mission.stages) {
      const key = `${mission.id}:${stage.stageKey}`;
      if (stage.status === 'completed' && !st.seenCompletedStages.has(key)) {
        st.seenCompletedStages.add(key);
        const anchor = getNodeAnchor(stage.departmentId ?? 'gate');
        const labelMap: Record<string, string> = {
          reasoning: '+IDEA!',
          research: '+DOCS!',
          planning: '+PLAN!',
          code_draft: '+CODE!',
          approval: 'DONE!',
        };
        st.popups.push({
          id: `done-${key}`,
          gx: anchor.gx + 0.5,
          gy: anchor.gy + 0.5,
          gz: 26,
          text: labelMap[stage.stageKey] ?? 'DONE!',
          bg: '#bbf7d0',
          fg: '#14532d',
          life: 1.7,
          maxLife: 1.7,
        });
        studioSound.playStageComplete();
      }
    }

    if (st.lastMissionStatus !== mission.status) {
      if (mission.status === 'waiting_approval') studioSound.playApprovalBell();
      else if (mission.status === 'paused_limit') studioSound.playLimitAlert();
      st.lastMissionStatus = mission.status;
    }
  }, [mission]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(320, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const st = stateRef.current;
      st.viewportW = w;
      st.viewportH = h;
      if (!st.hasUserMovedCamera) {
        st.camera = computeFitCamera(w, h);
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let simTime = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      simTime += dt;

      const st = stateRef.current;

      // Advance autonomous living office workers & A* room navigation
      simulation.update(dt, st.mission);

      // Smooth Click-to-Follow Camera tracking selected worker across rooms
      if (st.followWorkerId && !st.dragStart) {
        const fw = simulation.getWorker(st.followWorkerId);
        if (fw) {
          const wp = isoProject(fw.gx, fw.gy, 10);
          const targetScale = Math.max(st.camera.scale, 1.55);
          const targetOx = st.viewportW / 2 - wp.x * targetScale - 60;
          const targetOy = st.viewportH / 2 - wp.y * targetScale;
          const lerp = Math.min(1, dt * 5.2);
          st.camera = {
            scale: st.camera.scale + (targetScale - st.camera.scale) * lerp,
            offsetX: st.camera.offsetX + (targetOx - st.camera.offsetX) * lerp,
            offsetY: st.camera.offsetY + (targetOy - st.camera.offsetY) * lerp,
          };
          st.hasUserMovedCamera = true;
        }
      }

      // Sync lightweight worker status snapshot to React UI every 450ms (for open Worker Bio card)
      st.snapshotTimer += dt;
      if (st.snapshotTimer >= 0.45) {
        st.snapshotTimer = 0;
        onWorkerSnapshot(simulation.workers.map((w) => ({ ...w })));
      }

      // Periodic Kairosoft floating "+TOK" / working chips above actively working mission agents
      st.popupCooldown -= dt;
      if (!mediaQuery.matches && st.popupCooldown <= 0) {
        const busyWorkers = simulation.workers.filter((w) => Boolean(w.missionWorkingStage));
        if (busyWorkers.length > 0) {
          st.popupCooldown = 1.6;
          const pick = busyWorkers[Math.floor(Math.random() * busyWorkers.length)];
          const tags = ['+IDEA', '+TOK', 'DRAFT', 'SYNC'];
          st.popups.push({
            id: `work-${now}`,
            gx: pick.gx,
            gy: pick.gy,
            gz: 24,
            text: tags[Math.floor(Math.random() * tags.length)],
            bg: '#fef9c3',
            fg: '#422006',
            life: 1.25,
            maxLife: 1.25,
          });
        }
      }

      for (let i = st.packets.length - 1; i >= 0; i--) {
        st.packets[i].t += dt;
        if (st.packets[i].t >= st.packets[i].dur) st.packets.splice(i, 1);
      }
      for (let i = st.sparkles.length - 1; i >= 0; i--) {
        const sp = st.sparkles[i];
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.life -= dt;
        if (sp.life <= 0) st.sparkles.splice(i, 1);
      }
      for (let i = st.popups.length - 1; i >= 0; i--) {
        st.popups[i].life -= dt;
        if (st.popups[i].life <= 0) st.popups.splice(i, 1);
      }

      renderIsoOffice(ctx, {
        profiles: st.profiles,
        mission: st.mission,
        completedMissionsCount: st.completedMissionsCount,
        feed: st.feed,
        webSearchEnabled: st.webSearchEnabled,
        selectedStationId: st.selectedStationId,
        selectedWorkerId: st.selectedWorkerId,
        hoveredTarget: st.hoveredTarget,
        workers: simulation.workers,
        cat: simulation.cat,
        pingPong: simulation.pingPong,
        packets: st.packets,
        sparkles: st.sparkles,
        popups: st.popups,
        simTime,
        lighting: st.lighting,
        reducedMotion: mediaQuery.matches,
        camera: st.camera,
        viewportW: st.viewportW,
        viewportH: st.viewportH,
      });

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [simulation, onWorkerSnapshot]);

  const screenToWorld = (clientX: number, clientY: number): { wx: number; wy: number; sx: number; sy: number } => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = stateRef.current.camera;
    return {
      wx: (sx - cam.offsetX) / cam.scale,
      wy: (sy - cam.offsetY) / cam.scale,
      sx,
      sy,
    };
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const st = stateRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.max(0.6, Math.min(3.4, st.camera.scale * factor));
    const ratio = nextScale / st.camera.scale;
    const nextCam: CameraTransform = {
      scale: nextScale,
      offsetX: mx - (mx - st.camera.offsetX) * ratio,
      offsetY: my - (my - st.camera.offsetY) * ratio,
    };
    st.camera = nextCam;
    st.hasUserMovedCamera = true;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const cam = stateRef.current.camera;
    stateRef.current.dragStart = {
      x: e.clientX,
      y: e.clientY,
      origX: cam.offsetX,
      origY: cam.offsetY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current;
    const { wx, wy, sx, sy } = screenToWorld(e.clientX, e.clientY);
    setCursorPos({ x: sx, y: sy });

    if (st.dragStart) {
      const dx = e.clientX - st.dragStart.x;
      const dy = e.clientY - st.dragStart.y;
      if (Math.hypot(dx, dy) > 5) {
        st.dragStart.moved = true;
        st.hasUserMovedCamera = true;
        if (st.followWorkerId) onStopFollow();
        setDragging(true);
        st.camera = {
          ...st.camera,
          offsetX: st.dragStart.origX + dx,
          offsetY: st.dragStart.origY + dy,
        };
      }
      return;
    }

    const hit = hitTestIsoWorld(wx, wy, simulation.workers, simulation.cat);
    setHoveredTarget(hit);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = stateRef.current;
    const ds = st.dragStart;
    st.dragStart = null;
    setDragging(false);

    if (ds && !ds.moved) {
      const { wx, wy } = screenToWorld(e.clientX, e.clientY);
      const hit = hitTestIsoWorld(wx, wy, simulation.workers, simulation.cat);
      if (!hit) return;

      if (hit.kind === 'cat') {
        const count = simulation.petCat();
        const pt = isoProject(simulation.cat.gx, simulation.cat.gy, 10);
        for (let i = 0; i < 6; i++) {
          const ang = (Math.PI * 2 * i) / 6;
          st.sparkles.push({
            x: pt.x,
            y: pt.y,
            vx: Math.cos(ang) * 16,
            vy: Math.sin(ang) * 16 - 8,
            life: 0.7,
            max: 0.7,
            color: '#f472b6',
          });
        }
        st.popups.push({
          id: `pet-${Date.now()}`,
          gx: simulation.cat.gx,
          gy: simulation.cat.gy,
          gz: 16,
          text: `♥ PURR x${count}`,
          bg: '#fce7f3',
          fg: '#9d174d',
          life: 1.5,
          maxLife: 1.5,
        });
        return;
      }

      studioSound.playClick();
      if (hit.kind === 'worker') {
        onSelectWorker(hit.id);
      } else {
        onSelectStation(hit.id);
      }
    }
  };

  const tooltip = hoveredTarget
    ? getTargetTooltip(hoveredTarget, simulation.workers, profiles, mission, webSearchEnabled, simulation.cat)
    : null;

  return (
    <div ref={containerRef} className="fixed inset-0 h-screen w-screen overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className={`pixel-canvas block h-full w-full ${
          dragging ? 'cursor-grabbing' : hoveredTarget ? 'cursor-pointer' : 'cursor-grab'
        }`}
        role="img"
        aria-label="Ciel 2.5D Isometric Multi-Room Studio with autonomous office workers, Ciel Overseer, Rec Room, Mochi the cat, Mission Archive, and 5-stage orchestration rooms."
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          stateRef.current.dragStart = null;
          setDragging(false);
        }}
        onPointerLeave={() => {
          setHoveredTarget(null);
        }}
      />

      {tooltip && !dragging && (
        <div
          className="pixel-panel pointer-events-none fixed z-20 max-w-xs rounded-lg px-3 py-2 text-xs"
          style={{
            left: Math.min(window.innerWidth - 280, cursorPos.x + 16),
            top: Math.max(64, cursorPos.y - 54),
          }}
        >
          <div className="font-semibold text-[var(--text-main)]">{tooltip.title}</div>
          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{tooltip.subtitle}</div>
        </div>
      )}
    </div>
  );
}
