import {
  DEPARTMENTS,
  type AccountProfile,
  type DepartmentId,
  type FeedEntry,
  type Mission,
  type OfficePacketEvent,
  type PodColorSlot,
} from '@mao/shared';
import {
  createStudioSpriteAtlas,
  type CharacterSpriteOpts,
  type LightingMode,
  type StudioSpriteAtlas,
} from './pixelArt';
import {
  GRID_COLS,
  GRID_ROWS,
  type CatState,
  type PingPongState,
  type SimWorker,
} from './simulation';

// Logical world space for Ciel's 16x15 6-Room Stardew x Kairosoft Isometric Studio
export const WORLD_W = 600;
export const WORLD_H = 386;

const TW = 32;
const TH = 16;
const OX = 292;
const OY = 76;

export type StationId =
  | 'reception'
  | 'archive'
  | 'whiteboard'
  | 'gate'
  | 'tools'
  | 'kiosk'
  | 'accounts'
  | DepartmentId;

export type HitTarget =
  | { kind: 'worker'; id: string }
  | { kind: 'cat' }
  | { kind: 'station'; id: StationId };

// Room Bounding Zones aligned 1:1 with simulation.ts A* doorway edges!
export const ROOM_ZONES = {
  'dept-strategy': { x0: 1, y0: 1, x1: 5.5, y1: 5.5, leadDesk: { gx: 1.8, gy: 1.9 }, subDesk: { gx: 3.7, gy: 2.6 } },
  'dept-research': { x0: 5.5, y0: 1, x1: 10.5, y1: 5.5, leadDesk: { gx: 6.8, gy: 1.9 }, subDesk: { gx: 8.8, gy: 2.6 } },
  tools: { x0: 10.5, y0: 1, x1: 15.5, y1: 5.5, rackA: { gx: 11.8, gy: 1.7 }, rackB: { gx: 13.8, gy: 1.7 } },
  reception: { x0: 1, y0: 6.5, x1: 5.5, y1: 10.6, desk: { gx: 2.1, gy: 7.9 } },
  archive: { x0: 4.0, y0: 6.7, x1: 5.3, y1: 8.1, pos: { gx: 4.5, gy: 7.3 } },
  gate: { x0: 1, y0: 10.6, x1: 5.5, y1: 14.5, desk: { gx: 2.1, gy: 11.9 } },
  'dept-engineering': { x0: 6.5, y0: 6.5, x1: 15.5, y1: 10.5, leadDesk: { gx: 8.1, gy: 7.6 }, subDesk: { gx: 11.2, gy: 7.6 }, extraDesk: { gx: 13.7, gy: 7.8 } },
  kiosk: { x0: 6.5, y0: 10.5, x1: 15.5, y1: 14.5 },
} as const;

export const WHITEBOARD_WALL = {
  gx0: 3.4,
  gx1: 9.8,
  gz0: 9,
  gz1: 29,
};

export interface VisualPacket {
  id: string;
  fgx: number;
  fgy: number;
  tgx: number;
  tgy: number;
  t: number;
  dur: number;
  kind: OfficePacketEvent['kind'];
  label: string;
}

export interface VisualSparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
}

export interface FloatingPopup {
  id: string;
  gx: number;
  gy: number;
  gz: number;
  text: string;
  bg: string;
  fg: string;
  life: number;
  maxLife: number;
}

export interface CameraTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface IsoRenderState {
  profiles: AccountProfile[];
  mission: Mission | null;
  completedMissionsCount: number;
  feed: FeedEntry[];
  webSearchEnabled: boolean;
  selectedStationId: StationId | null;
  selectedWorkerId: string | null;
  hoveredTarget: HitTarget | null;
  workers: SimWorker[];
  cat: CatState;
  pingPong: PingPongState;
  packets: VisualPacket[];
  sparkles: VisualSparkle[];
  popups: FloatingPopup[];
  simTime: number;
  lighting: LightingMode;
  reducedMotion: boolean;
  camera: CameraTransform;
  viewportW: number;
  viewportH: number;
}

const atlasCache = new Map<LightingMode, StudioSpriteAtlas>();

function getAtlas(mode: LightingMode): StudioSpriteAtlas {
  let a = atlasCache.get(mode);
  if (!a) {
    a = createStudioSpriteAtlas(mode);
    atlasCache.set(mode, a);
  }
  return a;
}

export function isoProject(gx: number, gy: number, gz = 0): { x: number; y: number } {
  return {
    x: OX + (gx - gy) * (TW / 2),
    y: OY + (gx + gy) * (TH / 2) - gz,
  };
}

export function worldToIsoGrid(wx: number, wy: number): { gx: number; gy: number } {
  const dx = wx - OX;
  const dy = wy - OY;
  return {
    gx: (dx / (TW / 2) + dy / (TH / 2)) / 2,
    gy: (dy / (TH / 2) - dx / (TW / 2)) / 2,
  };
}

export function computeFitCamera(viewportW: number, viewportH: number): CameraTransform {
  const padX = 28;
  const padY = 58;
  const availW = Math.max(240, viewportW - padX * 2);
  const availH = Math.max(200, viewportH - padY * 2);
  const scale = Math.max(0.65, Math.min(availW / WORLD_W, availH / WORLD_H));
  const offsetX = (viewportW - WORLD_W * scale) / 2;
  const offsetY = (viewportH - WORLD_H * scale) / 2 + 8;
  return { scale, offsetX, offsetY };
}

export function getNodeAnchor(nodeId: string): { gx: number; gy: number } {
  if (nodeId === 'reception') return ROOM_ZONES.reception.desk;
  if (nodeId === 'archive') return ROOM_ZONES.archive.pos;
  if (nodeId === 'gate') return ROOM_ZONES.gate.desk;
  if (nodeId === 'tools') return { gx: 12.8, gy: 2.5 };
  if (nodeId === 'whiteboard') return { gx: 6.4, gy: 0.4 };
  if (nodeId === 'kiosk') return { gx: 14.1, gy: 13.4 };
  if (nodeId === 'dept-strategy') return ROOM_ZONES['dept-strategy'].leadDesk;
  if (nodeId === 'dept-research') return ROOM_ZONES['dept-research'].leadDesk;
  if (nodeId === 'dept-engineering') return ROOM_ZONES['dept-engineering'].leadDesk;
  return ROOM_ZONES.reception.desk;
}

export function getTargetTooltip(
  target: HitTarget,
  workers: SimWorker[],
  profiles: AccountProfile[],
  mission: Mission | null,
  webSearchEnabled: boolean,
  cat: CatState,
): { title: string; subtitle: string } {
  if (target.kind === 'cat') {
    return {
      title: 'Mochi the Studio Cat',
      subtitle: `Click to pet Mochi! ♥ (Petted ${cat.petCount} time${cat.petCount === 1 ? '' : 's'})`,
    };
  }
  if (target.kind === 'worker') {
    const w = workers.find((item) => item.id === target.id);
    if (w) {
      return {
        title: `${w.persona.name} · ${w.persona.title}`,
        subtitle: `${w.activityLabel} · Click for bio, camera follow & commands`,
      };
    }
  }
  const stationId = target.kind === 'station' ? target.id : 'reception';
  if (stationId === 'reception') {
    return { title: 'Reception Lobby', subtitle: 'Click to compose mission brief & choose local workspace [M]' };
  }
  if (stationId === 'archive') {
    return { title: 'Mission History Filing Cabinet', subtitle: 'Click to browse past missions & transcripts [H]' };
  }
  if (stationId === 'whiteboard') {
    return { title: 'War Room Corkboard', subtitle: 'Click to inspect the 5-stage pipeline & transcripts [W]' };
  }
  if (stationId === 'gate') {
    const pending = mission?.status === 'waiting_approval' ? mission.stagedChanges.length : 0;
    return {
      title: 'Approval Gate Vault',
      subtitle:
        pending > 0
          ? `${pending} staged file diff(s) waiting for your approval! [G]`
          : 'Click to review staged diffs, approve writes, or undo [G]',
    };
  }
  if (stationId === 'tools') {
    return {
      title: 'Server & Tools Room',
      subtitle: `Web Search: ${webSearchEnabled ? 'ON' : 'OFF'} · Click to inspect files & toggle search [T]`,
    };
  }
  if (stationId === 'kiosk') {
    return {
      title: 'Rec Room & Break Lounge',
      subtitle: 'Ping-pong, arcade, espresso, Mochi & Live Feed Kiosk [F]',
    };
  }
  const dept = DEPARTMENTS.find((d) => d.id === stationId);
  if (dept) {
    const activeAcct = profiles.find((p) => p.isActive) ?? profiles[0];
    return {
      title: dept.name,
      subtitle: `Powered by ${activeAcct?.label ?? 'Active Account'} · Click for department subagents & output`,
    };
  }
  return { title: 'Ciel Studio', subtitle: 'Drag to pan · Scroll to zoom' };
}

function pointInPolygon(x: number, y: number, pts: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hitTestIsoWorld(
  wx: number,
  wy: number,
  workers: SimWorker[],
  cat: CatState,
): HitTarget | null {
  // 1. Individual Roaming Workers (check front-to-back by depth so foreground workers win!)
  const sortedWorkers = [...workers].sort((a, b) => b.gx + b.gy - (a.gx + a.gy));
  for (const w of sortedWorkers) {
    const p = isoProject(w.gx, w.gy, 10);
    if (Math.abs(wx - p.x) <= 10 && Math.abs(wy - p.y) <= 14) {
      return { kind: 'worker', id: w.id };
    }
  }

  // 2. Mochi the Office Cat (clickable to pet!)
  const catPt = isoProject(cat.gx, cat.gy, 4);
  if (Math.abs(wx - catPt.x) <= 12 && Math.abs(wy - catPt.y) <= 10) {
    return { kind: 'cat' };
  }

  // 3. Elevated Back-Wall War Room Corkboard
  const wbPoly = [
    isoProject(WHITEBOARD_WALL.gx0, 0.05, WHITEBOARD_WALL.gz0),
    isoProject(WHITEBOARD_WALL.gx1, 0.05, WHITEBOARD_WALL.gz0),
    isoProject(WHITEBOARD_WALL.gx1, 0.05, WHITEBOARD_WALL.gz1),
    isoProject(WHITEBOARD_WALL.gx0, 0.05, WHITEBOARD_WALL.gz1),
  ];
  if (pointInPolygon(wx, wy, wbPoly)) return { kind: 'station', id: 'whiteboard' };

  // 4. Floor Room Zones
  const { gx, gy } = worldToIsoGrid(wx, wy);

  // Mission History Filing Cabinet inside Reception Lobby
  const arch = ROOM_ZONES.archive;
  if (gx >= arch.x0 && gx <= arch.x1 && gy >= arch.y0 && gy <= arch.y1) {
    return { kind: 'station', id: 'archive' };
  }
  if (gx >= 1 && gx <= 5.5 && gy >= 1 && gy <= 5.5) return { kind: 'station', id: 'dept-strategy' };
  if (gx >= 5.5 && gx <= 10.5 && gy >= 1 && gy <= 5.5) return { kind: 'station', id: 'dept-research' };
  if (gx >= 10.5 && gx <= 15.5 && gy >= 1 && gy <= 5.5) return { kind: 'station', id: 'tools' };
  if (gx >= 1 && gx <= 5.5 && gy >= 6.5 && gy <= 10.6) return { kind: 'station', id: 'reception' };
  if (gx >= 1 && gx <= 5.5 && gy >= 10.6 && gy <= 14.5) return { kind: 'station', id: 'gate' };
  if (gx >= 6.5 && gx <= 15.5 && gy >= 6.5 && gy <= 10.5) return { kind: 'station', id: 'dept-engineering' };
  if (gx >= 6.5 && gx <= 15.5 && gy >= 10.5 && gy <= 14.5) return { kind: 'station', id: 'kiosk' };

  return null;
}

function getSlotColors(slot: PodColorSlot, mode: LightingMode): { main: string; rug: string; border: string } {
  const isDark = mode === 'night';
  if (slot === 'blue') {
    return isDark
      ? { main: '#4f8df7', rug: '#2a416e', border: '#6ea2fa' }
      : { main: '#3c78d8', rug: '#7ba7e0', border: '#2e5da8' };
  }
  if (slot === 'emerald') {
    return isDark
      ? { main: '#38b87c', rug: '#234a3a', border: '#57d49a' }
      : { main: '#2f9e66', rug: '#7cc49b', border: '#23734a' };
  }
  return isDark
    ? { main: '#eba038', rug: '#5c3f1d', border: '#f5be62' }
    : { main: '#d98423', rug: '#e8b96b', border: '#a86016' };
}

export function renderIsoOffice(ctx: CanvasRenderingContext2D, state: IsoRenderState): void {
  const {
    lighting,
    simTime,
    profiles,
    mission,
    completedMissionsCount,
    webSearchEnabled,
    selectedStationId,
    selectedWorkerId,
    hoveredTarget,
    workers,
    cat,
    pingPong,
    reducedMotion,
    camera,
    viewportW,
    viewportH,
  } = state;

  const isDark = lighting === 'night';
  const isSunset = lighting === 'sunset';
  const atlas = getAtlas(lighting);

  const pal = {
    skyTop: isDark ? '#0b1022' : isSunset ? '#d97a54' : '#c9e4c5',
    skyBottom: isDark ? '#1a2038' : isSunset ? '#f7c588' : '#f2e5c6',
    slabLeft: isDark ? '#3a271c' : isSunset ? '#8a5534' : '#9c6839',
    slabRight: isDark ? '#261811' : isSunset ? '#683d23' : '#7a4d28',
    wallPlasterL: isDark ? '#272c42' : isSunset ? '#f5d6be' : '#f7edd6',
    wallPlasterR: isDark ? '#212538' : isSunset ? '#e8c4a9' : '#ede0c2',
    wainscotL: isDark ? '#4a3324' : isSunset ? '#b87644' : '#c78c52',
    wainscotR: isDark ? '#3b281c' : isSunset ? '#9e6236' : '#b27842',
    trimTop: isDark ? '#6a4b35' : isSunset ? '#d99660' : '#e3b47a',
    trimLine: isDark ? '#1c1518' : '#7d4d27',
    windowSky: isDark ? '#0f1c3a' : isSunset ? '#f59e6c' : '#8ed1f5',
    sunbeam: isSunset ? 'rgba(255,168,92,0.24)' : 'rgba(255,238,168,0.22)',
    deskTop: isDark ? '#8a5e3c' : isSunset ? '#d4925a' : '#e0aa6d',
    deskLeft: isDark ? '#644229' : isSunset ? '#ad703e' : '#bc8248',
    deskRight: isDark ? '#4a2f1c' : isSunset ? '#875229' : '#945f2f',
    woodOutline: isDark ? '#14111c' : '#3d2518',
    monitorBezel: isDark ? '#3a4258' : '#4a5568',
    monitorOff: isDark ? '#181e2c' : '#2d3748',
    badgeBg: isDark ? '#1a1f30' : '#fff8e7',
    badgeBorder: isDark ? '#5d4a3a' : '#8f5d32',
    badgeText: isDark ? '#f6efe2' : '#3a2416',
    muted: isDark ? '#98a3be' : '#7a5b40',
    primary: isDark ? '#5596fa' : '#2d6cdf',
    cyan: isDark ? '#32bdd6' : '#1b8ea6',
    success: isDark ? '#42c97b' : '#2e9e5b',
    warning: isDark ? '#f4b03e' : '#d98218',
    error: isDark ? '#f05a5a' : '#cc3b3b',
    purple: isDark ? '#b478f7' : '#8948d6',
  };

  // 1. Sky / Golden Hour Sunset / Twilight Backdrop
  const grad = ctx.createLinearGradient(0, 0, 0, viewportH);
  grad.addColorStop(0, pal.skyTop);
  grad.addColorStop(1, pal.skyBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, viewportW, viewportH);

  if (isDark) {
    for (let i = 0; i < 40; i++) {
      const sx = (i * 197 + 43) % Math.max(400, viewportW);
      const sy = (i * 113 + 29) % Math.max(300, Math.round(viewportH * 0.65));
      const tw = !reducedMotion && Math.sin(simTime * 2.4 + i) > 0.4 ? 0.9 : 0.35;
      ctx.fillStyle = `rgba(255,244,196,${tw})`;
      ctx.fillRect(sx, sy, i % 4 === 0 ? 3 : 2, i % 4 === 0 ? 3 : 2);
    }
  } else {
    ctx.fillStyle = isSunset ? 'rgba(255,220,175,0.45)' : 'rgba(255,253,245,0.48)';
    for (let i = 0; i < 6; i++) {
      const drift = reducedMotion ? 0 : (simTime * (4 + (i % 3) * 2)) % (viewportW + 180);
      const cx = ((i * 270 + drift) % (viewportW + 180)) - 90;
      const cy = 54 + (i % 3) * 58;
      ctx.fillRect(Math.round(cx), cy, 58, 12);
      ctx.fillRect(Math.round(cx) + 10, cy - 8, 36, 8);
    }
  }

  ctx.save();
  ctx.translate(camera.offsetX, camera.offsetY);
  ctx.scale(camera.scale, camera.scale);
  ctx.imageSmoothingEnabled = false;

  const poly = (pts: Array<{ x: number; y: number }>, fill?: string | null, stroke?: string | null, alpha = 1) => {
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawIsoBox = (
    gx: number,
    gy: number,
    gw: number,
    gd: number,
    h: number,
    topCol: string,
    leftCol: string,
    rightCol: string,
    gz = 0,
    strokeCol?: string,
    alpha = 1,
  ) => {
    const p10 = isoProject(gx + gw, gy, gz);
    const p11 = isoProject(gx + gw, gy + gd, gz);
    const p01 = isoProject(gx, gy + gd, gz);
    const t00 = isoProject(gx, gy, gz + h);
    const t10 = isoProject(gx + gw, gy, gz + h);
    const t11 = isoProject(gx + gw, gy + gd, gz + h);
    const t01 = isoProject(gx, gy + gd, gz + h);

    poly([p01, p11, t11, t01], leftCol, strokeCol, alpha);
    poly([p10, p11, t11, t10], rightCol, strokeCol, alpha);
    poly([t00, t10, t11, t01], topCol, strokeCol, alpha);
  };

  // Cutaway interior room partition wall (low Stardew oak wainscoting + optional glass upper trim)
  const drawCutawayWall = (
    gx: number,
    gy: number,
    gw: number,
    gd: number,
    glass = false,
  ) => {
    const baseH = 9.5;
    drawIsoBox(gx, gy, gw, gd, baseH, pal.trimTop, pal.wainscotL, pal.wainscotR, 0, pal.woodOutline);
    if (glass) {
      drawIsoBox(
        gx,
        gy,
        gw,
        gd,
        6.5,
        'rgba(186,230,253,0.45)',
        'rgba(147,197,253,0.34)',
        'rgba(125,211,252,0.28)',
        baseH,
        pal.trimLine,
      );
    }
  };

  // Wooden doorway posts framing an open room entrance
  const drawDoorwayPosts = (gxA: number, gyA: number, gxB: number, gyB: number) => {
    drawIsoBox(gxA, gyA, 0.22, 0.22, 13, pal.trimTop, pal.wainscotL, pal.wainscotR, 0, pal.woodOutline);
    drawIsoBox(gxB, gyB, 0.22, 0.22, 13, pal.trimTop, pal.wainscotL, pal.wainscotR, 0, pal.woodOutline);
  };

  const drawWovenRug = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    rugCol: string,
    borderCol: string,
    selected: boolean,
    hovered: boolean,
  ) => {
    const pad = 0.22;
    const outer = [
      isoProject(x0 + pad, y0 + pad),
      isoProject(x1 - pad, y0 + pad),
      isoProject(x1 - pad, y1 - pad),
      isoProject(x0 + pad, y1 - pad),
    ];
    const inset = 0.38;
    const inner = [
      isoProject(x0 + inset, y0 + inset),
      isoProject(x1 - inset, y0 + inset),
      isoProject(x1 - inset, y1 - inset),
      isoProject(x0 + inset, y1 - inset),
    ];

    poly(outer, rugCol, null, selected ? 0.54 : hovered ? 0.46 : 0.34);
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(255,244,214,0.26)' : 'rgba(255,250,235,0.65)';
    ctx.lineWidth = 0.85;
    ctx.setLineDash([2.5, 2]);
    ctx.beginPath();
    ctx.moveTo(inner[0].x, inner[0].y);
    for (let i = 1; i < inner.length; i++) ctx.lineTo(inner[i].x, inner[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = selected ? '#fff8d6' : hovered ? pal.badgeText : borderCol;
    ctx.lineWidth = selected ? 1.8 : hovered ? 1.4 : 0.9;
    ctx.beginPath();
    ctx.moveTo(outer[0].x, outer[0].y);
    for (let i = 1; i < outer.length; i++) ctx.lineTo(outer[i].x, outer[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  const drawCozyDesk = (
    gx: number,
    gy: number,
    active: boolean,
    screenCol: string,
    isExec: boolean,
    withLamp: boolean,
  ) => {
    const w = isExec ? 1.28 : 1.02;
    const d = 0.72;
    poly(
      [
        isoProject(gx + 0.08, gy + 0.08),
        isoProject(gx + w + 0.1, gy + 0.08),
        isoProject(gx + w + 0.1, gy + d + 0.1),
        isoProject(gx + 0.08, gy + d + 0.1),
      ],
      'rgba(24,14,8,0.22)',
    );
    drawIsoBox(gx, gy, w, d, 7.2, pal.deskTop, pal.deskLeft, pal.deskRight, 0, pal.woodOutline);
    const drw = isoProject(gx + w * 0.5, gy + d + 0.02, 4.0);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(drw.x - 2, drw.y - 0.5, 4, 1.5);

    const monW = isExec ? 0.72 : 0.54;
    const monX = gx + (w - monW) / 2;
    drawIsoBox(
      monX,
      gy + 0.1,
      monW,
      0.22,
      6.8,
      pal.monitorBezel,
      active ? screenCol : pal.monitorOff,
      pal.monitorOff,
      7.3,
      pal.woodOutline,
    );
    if (active) {
      const mPt = isoProject(monX + 0.08, gy + 0.33, 12);
      const flick = reducedMotion ? 0 : Math.floor(simTime * 5) % 3;
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.fillRect(mPt.x + 1, mPt.y, 4 + (flick === 0 ? 2 : 0), 1);
      ctx.fillRect(mPt.x + 1, mPt.y + 2, 3 + (flick === 1 ? 3 : 1), 1);
    }
    drawIsoBox(monX + 0.06, gy + 0.44, monW - 0.12, 0.18, 1.0, '#f8f2e4', '#d6cbb8', '#b7aa94', 7.3);

    const mugPt = isoProject(gx + w - 0.18, gy + 0.48, 7.5);
    ctx.drawImage(atlas.mugSprite, Math.round(mugPt.x - 3), Math.round(mugPt.y - 5), 6, 5);

    if (withLamp) {
      const lp = isoProject(gx + 0.16, gy + 0.16, 7.5);
      if (isDark || isSunset) {
        const halo = ctx.createRadialGradient(lp.x, lp.y - 2, 2, lp.x, lp.y + 4, isDark ? 26 : 18);
        halo.addColorStop(0, isDark ? 'rgba(255,214,112,0.38)' : 'rgba(255,205,112,0.22)');
        halo.addColorStop(1, 'rgba(255,190,80,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(lp.x - 26, lp.y - 26, 52, 52);
      }
      ctx.drawImage(atlas.deskLamp, Math.round(lp.x - 4), Math.round(lp.y - 8), 8, 8);
    }
  };

  const drawPixelSign = (text: string, gx: number, gy: number, gz: number, accent: string, highlight = false) => {
    const p = isoProject(gx, gy, gz);
    ctx.save();
    ctx.font = '700 6px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = Math.ceil(ctx.measureText(text).width) + 9;
    const x = Math.round(p.x - tw / 2);
    const y = Math.round(p.y - 5.5);
    ctx.fillStyle = 'rgba(26,15,8,0.3)';
    ctx.fillRect(x + 1, y + 1.5, tw, 10.5);
    ctx.fillStyle = pal.badgeBg;
    ctx.fillRect(x, y, tw, 10.5);
    ctx.fillStyle = accent;
    ctx.fillRect(x + 1, y + 1, 2.5, 8.5);
    ctx.strokeStyle = highlight ? accent : pal.badgeBorder;
    ctx.lineWidth = highlight ? 1.2 : 0.85;
    ctx.strokeRect(x, y, tw, 10.5);
    ctx.fillStyle = pal.badgeText;
    ctx.fillText(text, x + 5, y + 7.5);
    ctx.restore();
  };

  const blitSprite = (sprite: HTMLCanvasElement, gx: number, gy: number, gz = 0, scale = 1.1) => {
    const p = isoProject(gx, gy, gz);
    const w = Math.round(sprite.width * scale);
    const h = Math.round(sprite.height * scale);
    ctx.drawImage(sprite, Math.round(p.x - w / 2), Math.round(p.y - h + 3), w, h);
  };

  const drawWorker = (w: SimWorker) => {
    const seed = w.id.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0);
    const isWorking = w.activity === 'working_mission' || w.activity === 'at_desk' || w.activity === 'arcade';
    const isWalking = w.activity === 'walking';
    const isSelected = selectedWorkerId === w.id;
    const isHovered = hoveredTarget?.kind === 'worker' && hoveredTarget.id === w.id;

    let frame: CharacterSpriteOpts['frame'] = 'idle';
    let hopZ = 0;

    if (w.activity === 'ping_pong' && !reducedMotion && Math.sin(simTime * 7 + seed) > 0.35) {
      frame = 'celebrate';
      hopZ = 1.4;
    } else if (isWalking) {
      frame = !reducedMotion && Math.floor(simTime * 8) % 2 === 0 ? 'walkA' : 'walkB';
      hopZ = frame === 'walkA' ? 1.3 : 0;
    } else if (isWorking) {
      frame = !reducedMotion && Math.floor(simTime * 11 + seed) % 2 === 0 ? 'typeA' : 'typeB';
      hopZ = frame === 'typeA' ? 0.6 : 0;
    } else if (!reducedMotion && ((simTime + seed * 0.37) % 4.3) < 0.14) {
      frame = 'blink';
    }

    const sprite = atlas.getCharacter(w.id, w.persona.shirtColor, w.persona.hairColor, {
      isLead: w.persona.isLead,
      isOverseer: w.persona.isOverseer,
      hasGlasses: w.persona.hasGlasses,
      frame,
      outline: pal.woodOutline,
    });

    const sh = isoProject(w.gx, w.gy, 0);
    // Selection / hover halo ring around feet
    if (isSelected || isHovered) {
      ctx.save();
      ctx.strokeStyle = isSelected ? '#fde047' : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(sh.x, sh.y + 1, 8.5, 4.2, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = 'rgba(24,14,8,0.28)';
    ctx.beginPath();
    ctx.ellipse(sh.x, sh.y + 1, 6.2, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    blitSprite(sprite, w.gx, w.gy, hopZ, 1.12);

    // Compact name plate OR live Stardew x Kairosoft dialogue speech bubble!
    if (w.speechText) {
      const p = isoProject(w.gx, w.gy, hopZ + 27);
      ctx.save();
      ctx.font = '600 6px ui-sans-serif, system-ui, sans-serif';
      const label = w.speechText.length > 30 ? `${w.speechText.slice(0, 29)}…` : w.speechText;
      const tw = Math.ceil(ctx.measureText(label).width) + 9;
      const bx = Math.round(p.x - tw / 2);
      const by = Math.round(p.y - 8);
      ctx.fillStyle = 'rgba(24,14,8,0.28)';
      ctx.fillRect(bx + 1, by + 1, tw, 11.5);
      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(bx, by, tw, 11.5);
      ctx.strokeStyle = w.persona.isOverseer ? '#d97706' : w.persona.shirtColor;
      ctx.lineWidth = 1.1;
      ctx.strokeRect(bx, by, tw, 11.5);
      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(Math.round(p.x - 1.5), by + 11, 3, 2);
      ctx.fillStyle = '#2d1c12';
      ctx.fillText(label, bx + 4.5, by + 7.8);
      ctx.restore();
    } else if (w.missionWorkingStage || isSelected || isHovered || w.persona.isOverseer) {
      const tag = w.missionWorkingStage ? `${w.persona.name} ⚡` : w.persona.isOverseer ? '★ Ciel' : w.persona.name;
      const p = isoProject(w.gx, w.gy, hopZ + 24);
      ctx.save();
      ctx.font = '700 5.8px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = Math.ceil(ctx.measureText(tag).width) + 7;
      const bx = Math.round(p.x - tw / 2);
      const by = Math.round(p.y - 6);
      ctx.fillStyle = pal.badgeBg;
      ctx.fillRect(bx, by, tw, 9);
      ctx.strokeStyle = w.persona.isOverseer ? '#f59e0b' : w.persona.shirtColor;
      ctx.lineWidth = 0.85;
      ctx.strokeRect(bx, by, tw, 9);
      ctx.fillStyle = pal.badgeText;
      ctx.fillText(tag, bx + 3.5, by + 6.5);
      ctx.restore();
    }
  };

  // 2. Floating studio island shadow & oak slab
  poly(
    [
      isoProject(0.5, GRID_ROWS + 0.6, -15),
      isoProject(GRID_COLS + 0.6, GRID_ROWS + 0.6, -15),
      isoProject(GRID_COLS + 0.6, 0.5, -15),
      isoProject(0.5, 0.5, -15),
    ],
    isDark ? 'rgba(0,0,0,0.36)' : 'rgba(66,46,24,0.18)',
  );
  poly(
    [isoProject(0, GRID_ROWS, 0), isoProject(GRID_COLS, GRID_ROWS, 0), isoProject(GRID_COLS, GRID_ROWS, -12), isoProject(0, GRID_ROWS, -12)],
    pal.slabLeft,
    pal.woodOutline,
  );
  poly(
    [isoProject(GRID_COLS, 0, 0), isoProject(GRID_COLS, GRID_ROWS, 0), isoProject(GRID_COLS, GRID_ROWS, -12), isoProject(GRID_COLS, 0, -12)],
    pal.slabRight,
    pal.woodOutline,
  );

  // 3. Textured 16-bit Wood Plank & Server-Room Stone Floor Tiles (16x15)
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const inServer = gx >= 11 && gy <= 5;
      const tile = inServer
        ? atlas.stoneTiles[(gx + gy) % atlas.stoneTiles.length]
        : atlas.woodTiles[(gx * 7 + gy * 13) % atlas.woodTiles.length];
      const topPt = isoProject(gx, gy);
      ctx.drawImage(tile, Math.round(topPt.x - 16), Math.round(topPt.y), 32, 16);
    }
  }

  // 4. Outer Back Walls (Cream Plaster + Oak Wainscoting + Windows + Paintings + Corkboard)
  const wallH = 36;
  const wainH = 13;
  poly([isoProject(0, 0, wainH), isoProject(0, GRID_ROWS, wainH), isoProject(0, GRID_ROWS, wallH), isoProject(0, 0, wallH)], pal.wallPlasterL, pal.trimLine);
  poly([isoProject(0, 0, wainH), isoProject(GRID_COLS, 0, wainH), isoProject(GRID_COLS, 0, wallH), isoProject(0, 0, wallH)], pal.wallPlasterR, pal.trimLine);
  poly([isoProject(0, 0, 0), isoProject(0, GRID_ROWS, 0), isoProject(0, GRID_ROWS, wainH), isoProject(0, 0, wainH)], pal.wainscotL, pal.trimLine);
  poly([isoProject(0, 0, 0), isoProject(GRID_COLS, 0, 0), isoProject(GRID_COLS, 0, wainH), isoProject(0, 0, wainH)], pal.wainscotR, pal.trimLine);

  drawIsoBox(0, -0.32, GRID_COLS, 0.32, 2.5, pal.trimTop, pal.wainscotL, pal.wainscotR, wallH, pal.woodOutline);
  drawIsoBox(-0.32, 0, 0.32, GRID_ROWS, 2.5, pal.trimTop, pal.wainscotL, pal.wainscotR, wallH, pal.woodOutline);

  // Cozy Stardew Windows with Daytime / Golden Sunset Sunbeams!
  for (const wy of [1.8, 7.6, 11.4]) {
    poly([isoProject(0.04, wy - 0.14, 14), isoProject(0.04, wy + 2.6, 14), isoProject(0.04, wy + 2.6, 29), isoProject(0.04, wy - 0.14, 29)], pal.wainscotL, pal.woodOutline);
    poly([isoProject(0.06, wy, 15.2), isoProject(0.06, wy + 2.45, 15.2), isoProject(0.06, wy + 2.45, 27.8), isoProject(0.06, wy, 27.8)], pal.windowSky, pal.woodOutline);
    poly([isoProject(0.07, wy + 1.15, 15.2), isoProject(0.07, wy + 1.3, 15.2), isoProject(0.07, wy + 1.3, 27.8), isoProject(0.07, wy + 1.15, 27.8)], pal.trimTop);
    if (!isDark) {
      poly([isoProject(0.1, wy, 0.1), isoProject(0.1, wy + 2.45, 0.1), isoProject(2.9, wy + 2.75, 0.1), isoProject(2.9, wy + 0.3, 0.1)], pal.sunbeam);
    } else {
      const s1 = isoProject(0.08, wy + 0.6, 24);
      const s2 = isoProject(0.08, wy + 1.8, 19);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(s1.x, s1.y, 1.5, 1.5);
      ctx.fillRect(s2.x, s2.y, 1.5, 1.5);
    }
  }

  // Framed Pixel Paintings + Studio Plaque
  const pSun = isoProject(1.6, 0.08, 23);
  ctx.drawImage(atlas.paintingSunset, Math.round(pSun.x - 10), Math.round(pSun.y - 7), 20, 14);
  const pNgt = isoProject(13.2, 0.08, 23);
  ctx.drawImage(atlas.paintingNight, Math.round(pNgt.x - 10), Math.round(pNgt.y - 7), 20, 14);
  drawPixelSign('CIEL · STUDIO', 0.12, 5.9, 24, pal.warning, true);

  // Interactive War Room Corkboard (5-Stage Sticky Notes)
  const wbSel = selectedStationId === 'whiteboard';
  const wbHov = hoveredTarget?.kind === 'station' && hoveredTarget.id === 'whiteboard';
  poly(
    [
      isoProject(WHITEBOARD_WALL.gx0 - 0.18, 0.04, WHITEBOARD_WALL.gz0 - 1.2),
      isoProject(WHITEBOARD_WALL.gx1 + 0.18, 0.04, WHITEBOARD_WALL.gz0 - 1.2),
      isoProject(WHITEBOARD_WALL.gx1 + 0.18, 0.04, WHITEBOARD_WALL.gz1 + 1.2),
      isoProject(WHITEBOARD_WALL.gx0 - 0.18, 0.04, WHITEBOARD_WALL.gz1 + 1.2),
    ],
    pal.wainscotL,
    wbSel ? '#fff8d6' : wbHov ? pal.badgeText : pal.woodOutline,
  );
  poly(
    [
      isoProject(WHITEBOARD_WALL.gx0, 0.06, WHITEBOARD_WALL.gz0),
      isoProject(WHITEBOARD_WALL.gx1, 0.06, WHITEBOARD_WALL.gz0),
      isoProject(WHITEBOARD_WALL.gx1, 0.06, WHITEBOARD_WALL.gz1),
      isoProject(WHITEBOARD_WALL.gx0, 0.06, WHITEBOARD_WALL.gz1),
    ],
    isDark ? '#253147' : '#d6a56e',
    pal.woodOutline,
  );
  const stages = mission?.stages ?? [];
  const pinCols = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7'];
  for (let i = 0; i < 5; i++) {
    const st = stages[i];
    const cardCol =
      st?.status === 'completed'
        ? '#86efac'
        : st?.status === 'running'
        ? '#93c5fd'
        : st?.status === 'waiting_approval'
        ? '#fde047'
        : st?.status === 'failed'
        ? '#fca5a5'
        : '#fff8dc';
    const sx = 3.9 + i * 1.12;
    poly([isoProject(sx, 0.09, 14), isoProject(sx + 0.82, 0.09, 14), isoProject(sx + 0.82, 0.09, 22), isoProject(sx, 0.09, 22)], cardCol, pal.woodOutline);
    const pin = isoProject(sx + 0.41, 0.1, 21);
    ctx.fillStyle = pinCols[i];
    ctx.fillRect(pin.x - 1, pin.y - 1, 2, 2);
  }
  drawPixelSign('5-STAGE BOARD', 6.6, 0.15, 31, pal.primary, wbSel || wbHov);

  // 5. Woven Area Rugs Inside Each Separated Room
  const gateWaiting = mission?.status === 'waiting_approval';
  const gateDone = mission?.status === 'completed';
  const activeAccount = profiles.find((p) => p.isActive) ?? profiles[0] ?? null;
  const studioCooldown = activeAccount?.authStatus === 'cooldown' || mission?.status === 'paused_limit';

  const isStHov = (id: StationId) => hoveredTarget?.kind === 'station' && hoveredTarget.id === id;

  // Back Row Rooms
  for (const dept of DEPARTMENTS) {
    const z = ROOM_ZONES[dept.id];
    const colors = getSlotColors(dept.colorSlot, lighting);
    drawWovenRug(
      z.x0,
      z.y0,
      z.x1,
      z.y1,
      studioCooldown ? '#6b2525' : colors.rug,
      studioCooldown ? pal.error : colors.border,
      selectedStationId === dept.id,
      isStHov(dept.id),
    );
  }
  drawWovenRug(10.5, 1, 15.5, 5.5, isDark ? '#3a2a5c' : '#a88bd9', pal.purple, selectedStationId === 'tools', isStHov('tools'));
  drawWovenRug(1, 6.5, 5.5, 10.6, isDark ? '#214d5c' : '#7ac2cf', pal.cyan, selectedStationId === 'reception', isStHov('reception'));
  drawWovenRug(
    1,
    10.6,
    5.5,
    14.5,
    gateWaiting ? (isDark ? '#6e4c14' : '#f4ca64') : gateDone ? (isDark ? '#1e4d33' : '#7ed6a1') : isDark ? '#4a351e' : '#e8be7d',
    gateWaiting ? pal.warning : gateDone ? pal.success : pal.warning,
    selectedStationId === 'gate',
    isStHov('gate'),
  );
  drawWovenRug(6.5, 10.5, 15.5, 14.5, isDark ? '#47302c' : '#e0a98d', isDark ? '#b57b66' : '#a85f46', selectedStationId === 'kiosk', isStHov('kiosk'));

  // 6. Depth-Sorted Interior Cutaway Walls, Furniture, Rec Items, Cat & Roaming Workers!
  const drawList: Array<{ depth: number; fn: () => void }> = [];

  // === INTERIOR SEPARATING WALLS WITH DOORWAYS (matching simulation.ts exact boundaries!) ===
  // Divider between Strategy Studio & Research Lab (gx=5.4, gy=0.1..5.4)
  drawList.push({ depth: 5.5 + 2.8, fn: () => drawCutawayWall(5.38, 0.1, 0.24, 5.3, false) });
  // Glass tech divider between Research Lab & Server Room (gx=10.4, gy=0.1..5.4)
  drawList.push({ depth: 10.5 + 2.8, fn: () => drawCutawayWall(10.38, 0.1, 0.24, 5.3, true) });
  // Front wall of Back Row (gy=5.38) with doorways at gx=3, gx=8, gx=13
  drawList.push({ depth: 1.5 + 5.5, fn: () => drawCutawayWall(0.1, 5.38, 2.35, 0.24, false) });
  drawList.push({ depth: 4.5 + 5.5, fn: () => drawCutawayWall(3.65, 5.38, 3.7, 0.24, false) });
  drawList.push({ depth: 10.0 + 5.5, fn: () => drawCutawayWall(8.65, 5.38, 3.7, 0.24, true) });
  drawList.push({ depth: 14.6 + 5.5, fn: () => drawCutawayWall(13.65, 5.38, 2.2, 0.24, true) });
  drawList.push({ depth: 3.1 + 5.5, fn: () => drawDoorwayPosts(2.38, 5.38, 3.55, 5.38) });
  drawList.push({ depth: 8.1 + 5.5, fn: () => drawDoorwayPosts(7.38, 5.38, 8.55, 5.38) });
  drawList.push({ depth: 13.1 + 5.5, fn: () => drawDoorwayPosts(12.38, 5.38, 13.55, 5.38) });

  // Lobby top wall (gy=6.38, doorway at gx=3) & east wall (gx=5.38, gy=6.5..14.8)
  drawList.push({ depth: 1.4 + 6.5, fn: () => drawCutawayWall(0.1, 6.38, 2.3, 0.24, false) });
  drawList.push({ depth: 4.5 + 6.5, fn: () => drawCutawayWall(3.65, 6.38, 1.9, 0.24, false) });
  drawList.push({ depth: 5.5 + 10.6, fn: () => drawCutawayWall(5.38, 6.5, 0.24, 8.2, false) });
  drawList.push({ depth: 3.1 + 6.5, fn: () => drawDoorwayPosts(2.38, 6.38, 3.55, 6.38) });

  // Engineering Bay north wall (gy=6.38, doorway at gx=9) & west wall (gx=6.45, doorway at gy=8)
  drawList.push({ depth: 7.5 + 6.5, fn: () => drawCutawayWall(6.5, 6.38, 1.9, 0.24, true) });
  drawList.push({ depth: 12.6 + 6.5, fn: () => drawCutawayWall(9.65, 6.38, 6.2, 0.24, true) });
  drawList.push({ depth: 9.1 + 6.5, fn: () => drawDoorwayPosts(8.38, 6.38, 9.55, 6.38) });
  drawList.push({ depth: 6.5 + 9.5, fn: () => drawCutawayWall(6.45, 8.65, 0.24, 2.7, true) });
  drawList.push({ depth: 6.5 + 13.8, fn: () => drawCutawayWall(6.45, 12.65, 0.24, 2.1, false) });

  // Partition between Engineering Bay & Rec Room (gy=10.38, doorway at gx=11)
  drawList.push({ depth: 8.6 + 10.5, fn: () => drawCutawayWall(6.5, 10.38, 3.9, 0.24, true) });
  drawList.push({ depth: 13.7 + 10.5, fn: () => drawCutawayWall(11.65, 10.38, 4.2, 0.24, false) });
  drawList.push({ depth: 11.1 + 10.5, fn: () => drawDoorwayPosts(10.38, 10.38, 11.55, 10.38) });

  // === ROOM 1: STRATEGY STUDIO FURNITURE ===
  const stratCol = getSlotColors('blue', lighting).main;
  drawList.push({ depth: 1.5 + 0.7, fn: () => blitSprite(atlas.bookshelf, 1.5, 0.75, 0, 1.2) });
  drawList.push({ depth: 1.8 + 1.9, fn: () => drawCozyDesk(1.8, 1.9, !studioCooldown, stratCol, true, true) });
  drawList.push({ depth: 3.7 + 2.6, fn: () => drawCozyDesk(3.7, 2.6, true, stratCol, false, false) });
  drawList.push({ depth: 1.8 + 4.3, fn: () => blitSprite(atlas.meetingTable, 1.85, 4.35, 0, 1.15) });
  drawList.push({ depth: 4.9 + 1.0, fn: () => blitSprite(atlas.plantFern, 4.9, 1.05, 0, 1.1) });

  // === ROOM 2: RESEARCH LAB FURNITURE ===
  const resCol = getSlotColors('emerald', lighting).main;
  drawList.push({ depth: 6.4 + 0.7, fn: () => blitSprite(atlas.bookshelf, 6.4, 0.75, 0, 1.2) });
  drawList.push({ depth: 9.7 + 0.75, fn: () => blitSprite(atlas.bookshelf, 9.7, 0.75, 0, 1.2) });
  drawList.push({ depth: 6.8 + 1.9, fn: () => drawCozyDesk(6.8, 1.9, !studioCooldown, resCol, true, true) });
  drawList.push({ depth: 8.8 + 2.6, fn: () => drawCozyDesk(8.8, 2.6, true, resCol, false, true) });
  drawList.push({ depth: 6.3 + 4.4, fn: () => blitSprite(atlas.globeStand, 6.3, 4.45, 0, 1.15) });
  drawList.push({ depth: 9.8 + 4.5, fn: () => blitSprite(atlas.plantMonstera, 9.8, 4.55, 0, 1.08) });

  // === ROOM 3: SERVER & TOOLS ROOM ===
  drawList.push({
    depth: 11.9 + 1.9,
    fn: () => {
      blitSprite(atlas.serverTower, 11.9, 1.9, 0, 1.32);
      const orb = isoProject(11.9, 1.9, 29);
      const pulse = !reducedMotion && webSearchEnabled ? 0.8 + 0.2 * Math.sin(simTime * 5) : 0.7;
      ctx.save();
      ctx.globalAlpha = pulse;
      if (webSearchEnabled) {
        ctx.fillStyle = 'rgba(52,211,153,0.36)';
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, 7.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = webSearchEnabled ? '#34d399' : pal.muted;
      ctx.fillRect(Math.round(orb.x - 2.5), Math.round(orb.y - 2.5), 5, 5);
      ctx.restore();
    },
  });
  drawList.push({ depth: 13.9 + 1.9, fn: () => blitSprite(atlas.serverTower, 13.9, 1.9, 0, 1.3) });
  drawList.push({ depth: 14.5 + 3.8, fn: () => blitSprite(atlas.filingCabinet, 14.5, 3.8, 0, 1.1) });

  // === CENTRAL HALLWAY HUB ===
  drawList.push({ depth: 6.0 + 6.1, fn: () => blitSprite(atlas.waterCooler, 6.0, 6.1, 0, 1.15) });
  drawList.push({ depth: 0.65 + 6.0, fn: () => blitSprite(atlas.plantMonstera, 0.65, 6.0, 0, 1.1) });

  // === ROOM 4: RECEPTION & APPROVAL LOBBY ===
  drawList.push({ depth: 2.1 + 7.9, fn: () => drawCozyDesk(2.1, 7.9, true, pal.cyan, true, true) });
  // Mission History Archive Filing Cabinet (clickable!)
  drawList.push({
    depth: 4.5 + 7.3,
    fn: () => {
      if (selectedStationId === 'archive' || isStHov('archive')) {
        const pt = isoProject(4.5, 7.3, 0);
        ctx.save();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(pt.x, pt.y + 1, 10, 5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      blitSprite(atlas.filingCabinet, 4.5, 7.3, 0, 1.2);
    },
  });
  drawList.push({ depth: 1.4 + 9.8, fn: () => blitSprite(atlas.visitorChair, 1.4, 9.8, 0, 1.12) });
  drawList.push({ depth: 4.6 + 9.8, fn: () => blitSprite(atlas.plantFern, 4.6, 9.8, 0, 1.1) });
  // Approval Gate Brass Vault Desk + Beacon Pillar
  drawList.push({
    depth: 2.1 + 11.9,
    fn: () => {
      const beaconCol =
        gateWaiting && !reducedMotion
          ? Math.sin(simTime * 7) > 0
            ? '#fbbf24'
            : '#fef08a'
          : gateDone
          ? pal.success
          : '#c98a3a';
      drawCozyDesk(2.1, 11.9, Boolean(mission), gateWaiting ? beaconCol : gateDone ? pal.success : pal.warning, true, false);
      drawIsoBox(1.25, 12.1, 0.44, 0.44, 14, beaconCol, '#8c5a2b', '#5e3919', 0, pal.woodOutline);
      if (gateWaiting || isDark || isSunset) {
        const bp = isoProject(1.47, 12.32, 14);
        const glow = ctx.createRadialGradient(bp.x, bp.y, 2, bp.x, bp.y, gateWaiting ? 28 : 18);
        glow.addColorStop(0, gateWaiting ? 'rgba(251,191,36,0.45)' : 'rgba(251,191,36,0.2)');
        glow.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(bp.x - 28, bp.y - 28, 56, 56);
      }
    },
  });

  // === ROOM 5: ENGINEERING BAY FURNITURE ===
  const engCol = getSlotColors('amber', lighting).main;
  drawList.push({ depth: 8.1 + 7.6, fn: () => drawCozyDesk(8.1, 7.6, !studioCooldown, engCol, true, true) });
  drawList.push({ depth: 11.2 + 7.6, fn: () => drawCozyDesk(11.2, 7.6, true, engCol, false, true) });
  drawList.push({ depth: 13.7 + 7.8, fn: () => drawCozyDesk(13.7, 7.8, false, engCol, false, false) });
  drawList.push({ depth: 14.8 + 9.5, fn: () => blitSprite(atlas.plantMonstera, 14.8, 9.5, 0, 1.05) });

  // === ROOM 6: REC ROOM & COZY BREAK LOUNGE ===
  // Espresso Bar with rising pixel steam
  drawList.push({
    depth: 7.6 + 11.4,
    fn: () => {
      blitSprite(atlas.espressoBar, 7.6, 11.4, 0, 1.15);
      if (!reducedMotion) {
        for (let s = 0; s < 2; s++) {
          const phase = (simTime * 5 + s * 4) % 8;
          const sp = isoProject(7.5 + s * 0.2, 11.35, 17 + phase);
          ctx.save();
          ctx.globalAlpha = Math.max(0.1, 0.75 - phase / 10);
          ctx.fillStyle = '#fffdf7';
          ctx.fillRect(Math.round(sp.x + Math.sin(phase) * 1.2), Math.round(sp.y), 2, 2);
          ctx.restore();
        }
      }
    },
  });
  // Donut & Snack Counter
  drawList.push({ depth: 9.2 + 11.2, fn: () => blitSprite(atlas.snackCounter, 9.2, 11.2, 0, 1.1) });

  // Ping-Pong Table + Live Bouncing Pixel Ball!
  drawList.push({
    depth: 10.95 + 12.6,
    fn: () => {
      blitSprite(atlas.pingPongTable, 10.95, 12.6, 0, 1.22);
      if (pingPong.active && !reducedMotion) {
        const swing = Math.sin(pingPong.ballT * Math.PI);
        const bgx = 10.95 + swing * 0.75;
        const bgy = 12.45;
        const bgz = 11 + Math.abs(Math.cos(pingPong.ballT * Math.PI)) * 6;
        const bp = isoProject(bgx, bgy, bgz);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(bp.x - 1.5), Math.round(bp.y - 1.5), 3, 3);
      }
    },
  });

  // Retro 16-Bit Arcade Cabinet (flickering screen!)
  drawList.push({
    depth: 14.0 + 11.4,
    fn: () => {
      const spr = !reducedMotion && Math.floor(simTime * 3) % 2 === 0 ? atlas.arcadeCabinetA : atlas.arcadeCabinetB;
      blitSprite(spr, 14.0, 11.4, 0, 1.18);
    },
  });

  // Office Cat "Mochi" on Plum Cushion (interactive pettable!)
  drawList.push({
    depth: cat.gx + cat.gy,
    fn: () => {
      const catHovered = hoveredTarget?.kind === 'cat';
      if (catHovered) {
        const cp = isoProject(cat.gx, cat.gy, 0);
        ctx.save();
        ctx.strokeStyle = '#f472b6';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(cp.x, cp.y + 1, 9, 4.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      const spr =
        cat.happyTimer > 0
          ? atlas.catHappy
          : !reducedMotion && Math.floor(simTime * 1.4) % 2 === 0
          ? atlas.catSleepA
          : atlas.catSleepB;
      blitSprite(spr, cat.gx, cat.gy, 0, 1.15);
      // Floating zZz when sleeping or ♥ when happy!
      if (!reducedMotion) {
        const zp = isoProject(cat.gx + 0.25, cat.gy, 11 + ((simTime * 3) % 5));
        ctx.save();
        ctx.font = '700 6px ui-monospace, monospace';
        ctx.fillStyle = cat.happyTimer > 0 ? '#ef4444' : pal.badgeText;
        ctx.globalAlpha = 0.85;
        ctx.fillText(cat.happyTimer > 0 ? '♥ purr!' : 'zZz', zp.x, zp.y);
        ctx.restore();
      }
    },
  });

  // Plush Lounge Sofa, Vinyl Player, Progressive Trophy Shelf & Live Feed Kiosk
  drawList.push({ depth: 11.1 + 14.0, fn: () => blitSprite(atlas.loungeSofa, 11.1, 14.0, 0, 1.18) });
  drawList.push({ depth: 9.7 + 13.9, fn: () => blitSprite(atlas.vinylPlayer, 9.7, 13.9, 0, 1.12) });
  drawList.push({
    depth: 12.7 + 13.9,
    fn: () => blitSprite(atlas.getTrophyShelf(completedMissionsCount), 12.7, 13.9, 0, 1.15),
  });
  drawList.push({ depth: 14.4 + 13.6, fn: () => blitSprite(atlas.kioskBoard, 14.4, 13.6, 0, 1.18) });

  // === ALL 7 FREE-ROAMING NAMED WORKERS ===
  for (const w of workers) {
    drawList.push({
      depth: w.gx + w.gy + 0.15,
      fn: () => drawWorker(w),
    });
  }

  drawList.sort((a, b) => a.depth - b.depth);
  for (const item of drawList) item.fn();

  // 7. Crisp Room Signs
  drawPixelSign('STRATEGY STUDIO', 3.1, 5.1, 1.5, stratCol, selectedStationId === 'dept-strategy');
  drawPixelSign('RESEARCH LAB', 8.0, 5.1, 1.5, resCol, selectedStationId === 'dept-research');
  drawPixelSign(webSearchEnabled ? 'SERVER · WEB ON' : 'SERVER · LOCAL', 13.0, 5.1, 1.5, pal.purple, selectedStationId === 'tools');
  drawPixelSign('RECEPTION LOBBY', 3.1, 10.2, 1.5, pal.cyan, selectedStationId === 'reception');
  drawPixelSign('ARCHIVE', 4.55, 7.3, 21, '#64748b', selectedStationId === 'archive');
  drawPixelSign(
    gateWaiting ? `APPROVAL GATE (${mission?.stagedChanges.length ?? 0})` : 'APPROVAL GATE',
    3.1,
    14.2,
    1.5,
    gateWaiting ? pal.warning : gateDone ? pal.success : pal.warning,
    selectedStationId === 'gate' || gateWaiting,
  );
  drawPixelSign('ENGINEERING BAY', 11.2, 10.1, 1.5, engCol, selectedStationId === 'dept-engineering');
  drawPixelSign('REC ROOM & LOUNGE', 11.2, 14.3, 1.5, pal.cyan, selectedStationId === 'kiosk');

  // 8. Arcing 3D Task Packets
  for (const pkt of state.packets) {
    const u = Math.min(1, pkt.t / pkt.dur);
    const gx = pkt.fgx + (pkt.tgx - pkt.fgx) * u;
    const gy = pkt.fgy + (pkt.tgy - pkt.fgy) * u;
    const gz = 14 + Math.sin(u * Math.PI) * 34;
    const col =
      pkt.kind === 'handoff'
        ? pal.purple
        : pkt.kind === 'tool'
        ? pal.cyan
        : pkt.kind === 'return'
        ? pal.success
        : pal.warning;

    const start = isoProject(pkt.fgx, pkt.fgy, 14);
    const end = isoProject(pkt.tgx, pkt.tgy, 14);
    const mid = isoProject((pkt.fgx + pkt.tgx) / 2, (pkt.fgy + pkt.tgy) / 2, 48);

    ctx.save();
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 2.5]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(mid.x, mid.y, end.x, end.y);
    ctx.stroke();
    ctx.restore();

    const pt = isoProject(gx, gy, gz);
    ctx.fillStyle = pal.woodOutline;
    ctx.fillRect(Math.round(pt.x - 4), Math.round(pt.y - 3), 8, 6);
    ctx.fillStyle = '#fff9e6';
    ctx.fillRect(Math.round(pt.x - 3), Math.round(pt.y - 2), 6, 4);
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(pt.x - 2), Math.round(pt.y - 1), 4, 2);
  }

  // 9. Sparkles
  if (!reducedMotion) {
    for (const sp of state.sparkles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sp.life / sp.max);
      ctx.fillStyle = sp.color;
      ctx.fillRect(Math.round(sp.x), Math.round(sp.y), 2.5, 2.5);
      ctx.restore();
    }
  }

  // 10. Kairosoft Floating Pop-Ups
  for (const pop of state.popups) {
    const u = 1 - pop.life / pop.maxLife;
    const alpha = pop.life < 0.35 ? Math.max(0, pop.life / 0.35) : 1;
    const pt = isoProject(pop.gx, pop.gy, pop.gz + u * 22);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 6.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = Math.ceil(ctx.measureText(pop.text).width) + 7;
    const bx = Math.round(pt.x - tw / 2);
    const by = Math.round(pt.y - 6);
    ctx.fillStyle = pal.woodOutline;
    ctx.fillRect(bx + 1, by + 1, tw, 10);
    ctx.fillStyle = pop.bg;
    ctx.fillRect(bx, by, tw, 10);
    ctx.strokeStyle = pal.woodOutline;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(bx, by, tw, 10);
    ctx.fillStyle = pop.fg;
    ctx.fillText(pop.text, bx + 3.5, by + 7.2);
    ctx.restore();
  }

  ctx.restore();
}
