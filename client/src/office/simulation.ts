import type { Mission, PipelineStageKey } from '@mao/shared';
import { WORKER_PERSONAS, type WorkerPersona } from './personas';
import { studioSound } from './sound';

export const GRID_COLS = 16;
export const GRID_ROWS = 15;

export type WorkerActivity =
  | 'at_desk'
  | 'walking'
  | 'coffee'
  | 'water_cooler'
  | 'ping_pong'
  | 'arcade'
  | 'pet_cat'
  | 'lounge'
  | 'chatting'
  | 'patrol'
  | 'working_mission';

export interface SimWorker {
  id: string;
  persona: WorkerPersona;
  gx: number;
  gy: number;
  path: Array<{ gx: number; gy: number }>;
  activity: WorkerActivity;
  activityLabel: string;
  targetActivity: WorkerActivity;
  activityTimer: number;
  mood: number; // 0..100
  energy: number; // 0..100
  speechText: string | null;
  speechTimer: number;
  lastBanter: string;
  partnerId: string | null;
  facingLeft: boolean;
  missionWorkingStage: PipelineStageKey | null;
}

export interface CatState {
  gx: number;
  gy: number;
  happyTimer: number;
  petCount: number;
}

export interface PingPongState {
  active: boolean;
  ballT: number;
  soundCooldown: number;
}

interface ActivitySpot {
  id: string;
  activity: WorkerActivity;
  label: string;
  gx: number;
  gy: number;
  durationMin: number;
  durationMax: number;
}

export const OFFICE_SPOTS: ActivitySpot[] = [
  { id: 'coffee', activity: 'coffee', label: 'Brewing espresso in Rec Room', gx: 7.8, gy: 12.2, durationMin: 5, durationMax: 9 },
  { id: 'cooler', activity: 'water_cooler', label: 'Chatting by the water cooler', gx: 6.2, gy: 6.3, durationMin: 5, durationMax: 9 },
  { id: 'pingpong_l', activity: 'ping_pong', label: 'Playing ping-pong in Rec Room', gx: 9.7, gy: 12.6, durationMin: 8, durationMax: 13 },
  { id: 'pingpong_r', activity: 'ping_pong', label: 'Playing ping-pong in Rec Room', gx: 12.2, gy: 12.6, durationMin: 8, durationMax: 13 },
  { id: 'arcade', activity: 'arcade', label: 'Playing 16-bit Arcade Cabinet', gx: 13.7, gy: 12.2, durationMin: 7, durationMax: 12 },
  { id: 'cat', activity: 'pet_cat', label: 'Petting Mochi the office cat', gx: 8.6, gy: 13.0, durationMin: 5, durationMax: 8 },
  { id: 'sofa', activity: 'lounge', label: 'Relaxing on the lounge couch', gx: 11.2, gy: 13.6, durationMin: 6, durationMax: 11 },
  { id: 'visit_strategy', activity: 'patrol', label: 'Visiting Strategy Studio', gx: 3.1, gy: 4.3, durationMin: 4, durationMax: 7 },
  { id: 'visit_research', activity: 'patrol', label: 'Browsing Research Lab shelves', gx: 8.1, gy: 4.3, durationMin: 4, durationMax: 7 },
  { id: 'visit_eng', activity: 'patrol', label: 'Checking in at Engineering Bay', gx: 10.2, gy: 9.3, durationMin: 4, durationMax: 7 },
  { id: 'visit_tools', activity: 'patrol', label: 'Inspecting Server & Tools Room', gx: 13.0, gy: 4.2, durationMin: 4, durationMax: 6 },
  { id: 'visit_lobby', activity: 'patrol', label: 'Checking Reception & Vault Lobby', gx: 3.1, gy: 10.6, durationMin: 4, durationMax: 7 },
];

/**
 * Edge-based interior room wall collision!
 * Rooms are separated cleanly by interior partition walls with real doorways:
 * - Horizontal wall between gy=5 and gy=6: doorways at gx=3 (Strategy), gx=8 (Research), gx=13 (Server Room)
 * - Vertical wall between gx=5 and gx=6 (gy=1..5): solid divider between Strategy & Research
 * - Vertical wall between gx=10 and gx=11 (gy=1..5): solid divider between Research & Server Room
 * - Horizontal wall between gy=6 and gy=7: doorways at gx=3 (Lobby), gx=6 (Spine), gx=9 (Engineering)
 * - Vertical wall between gx=5 and gx=6 (gy=7..14): solid wall between Lobby & Spine
 * - Vertical wall between gx=6 and gx=7 (gy=7..14): doorways at gx=6->7 on gy=8 (Engineering) and gy=12 (Rec Room)
 * - Horizontal wall between gy=10 and gy=11 (gx=7..15): doorway at gx=11 (Engineering <-> Rec Room)
 */
function canStepBetween(x1: number, y1: number, x2: number, y2: number): boolean {
  if (x2 < 1 || x2 >= GRID_COLS || y2 < 1 || y2 >= GRID_ROWS) return false;
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  // Crossing horizontal boundary y=5 <-> y=6
  if (minY === 5 && maxY === 6 && x1 === x2) {
    return x1 === 3 || x1 === 8 || x1 === 13;
  }
  // Crossing horizontal boundary y=6 <-> y=7
  if (minY === 6 && maxY === 7 && x1 === x2) {
    return x1 === 3 || x1 === 6 || x1 === 9;
  }
  // Crossing horizontal boundary y=10 <-> y=11 (between Engineering & Rec Room)
  if (minY === 10 && maxY === 11 && x1 === x2 && x1 >= 7) {
    return x1 === 11;
  }
  // Crossing vertical boundary x=5 <-> x=6
  if (minX === 5 && maxX === 6 && y1 === y2) {
    return y1 === 6; // Open only in main central hallway!
  }
  // Crossing vertical boundary x=10 <-> x=11 (back row rooms)
  if (minX === 10 && maxX === 11 && y1 === y2 && y1 <= 5) {
    return false;
  }
  // Crossing vertical boundary x=6 <-> x=7 (front half: Engineering & Rec Room doors)
  if (minX === 6 && maxX === 7 && y1 === y2 && y1 >= 7) {
    return y1 === 8 || y1 === 12;
  }
  return true;
}

export function findRoomPath(
  fromGx: number,
  fromGy: number,
  toGx: number,
  toGy: number,
): Array<{ gx: number; gy: number }> {
  const sx = Math.max(1, Math.min(GRID_COLS - 1, Math.round(fromGx)));
  const sy = Math.max(1, Math.min(GRID_ROWS - 1, Math.round(fromGy)));
  const tx = Math.max(1, Math.min(GRID_COLS - 1, Math.round(toGx)));
  const ty = Math.max(1, Math.min(GRID_ROWS - 1, Math.round(toGy)));

  if (sx === tx && sy === ty) {
    return [{ gx: toGx, gy: toGy }];
  }

  const key = (x: number, y: number) => `${x},${y}`;
  const open: Array<{ x: number; y: number; g: number; f: number }> = [
    { x: sx, y: sy, g: 0, f: Math.abs(tx - sx) + Math.abs(ty - sy) },
  ];
  const cameFrom = new Map<string, { x: number; y: number }>();
  const gScore = new Map<string, number>([[key(sx, sy), 0]]);
  const closed = new Set<string>();

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    const ck = key(cur.x, cur.y);
    if (cur.x === tx && cur.y === ty) {
      const rev: Array<{ gx: number; gy: number }> = [{ gx: toGx, gy: toGy }];
      let node: { x: number; y: number } | undefined = cameFrom.get(ck);
      while (node && !(node.x === sx && node.y === sy)) {
        rev.push({ gx: node.x, gy: node.y });
        node = cameFrom.get(key(node.x, node.y));
      }
      rev.reverse();
      return rev;
    }
    closed.add(ck);

    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nk = key(nx, ny);
      if (closed.has(nk)) continue;
      if (!canStepBetween(cur.x, cur.y, nx, ny)) continue;

      const tentativeG = cur.g + 1;
      if (tentativeG < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, { x: cur.x, y: cur.y });
        gScore.set(nk, tentativeG);
        const h = Math.abs(tx - nx) + Math.abs(ty - ny);
        const existing = open.find((n) => n.x === nx && n.y === ny);
        if (existing) {
          existing.g = tentativeG;
          existing.f = tentativeG + h;
        } else {
          open.push({ x: nx, y: ny, g: tentativeG, f: tentativeG + h });
        }
      }
    }
  }

  return [{ gx: toGx, gy: toGy }];
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class OfficeSimulation {
  public workers: SimWorker[];
  public cat: CatState = { gx: 8.6, gy: 13.7, happyTimer: 0, petCount: 0 };
  public pingPong: PingPongState = { active: false, ballT: 0, soundCooldown: 0 };
  private socialCheckTimer = 1.5;

  constructor() {
    this.workers = WORKER_PERSONAS.map((persona, idx) => ({
      id: persona.id,
      persona,
      gx: persona.homeDesk.gx,
      gy: persona.homeDesk.gy,
      path: [],
      activity: 'at_desk',
      activityLabel: persona.isOverseer ? 'Managing studio from Reception' : `Working in ${persona.title}`,
      targetActivity: 'at_desk',
      activityTimer: 2 + idx * 1.4,
      mood: 84 + (idx % 12),
      energy: 78 + ((idx * 7) % 18),
      speechText: null,
      speechTimer: 0,
      lastBanter: persona.chatLines[0],
      partnerId: null,
      facingLeft: false,
      missionWorkingStage: null,
    }));
  }

  getWorker(id: string): SimWorker | undefined {
    return this.workers.find((w) => w.id === id);
  }

  announceTriage(mission: Mission): void {
    const ciel = this.getWorker('worker-ciel');
    if (!ciel) return;
    const msgMap: Record<Mission['resolvedMode'], string> = {
      quick_ask: 'Quick Ask! Routing straight to Research Lab.',
      quick_edit: 'Quick Edit! Engineering Bay, direct patch!',
      research_spec: 'Research & Plan! Lab + Strategy on it.',
      full: 'Full 5-stage build — all departments ready!',
    };
    this.say(ciel, msgMap[mission.resolvedMode], 3.8);
  }

  petCat(): number {
    this.cat.happyTimer = 3.2;
    this.cat.petCount += 1;
    studioSound.playPurr();
    return this.cat.petCount;
  }

  commandWorker(workerId: string, command: 'coffee' | 'ping_pong' | 'desk'): void {
    const w = this.getWorker(workerId);
    if (!w) return;
    w.partnerId = null;

    if (command === 'desk') {
      this.walkWorkerTo(w, w.persona.homeDesk.gx, w.persona.homeDesk.gy, 'at_desk', 'Back at desk!', 10);
      this.say(w, 'Heading back to my desk!', 2.6);
      studioSound.playClick();
      return;
    }

    if (command === 'coffee') {
      const spot = OFFICE_SPOTS.find((s) => s.id === 'coffee')!;
      this.walkWorkerTo(w, spot.gx, spot.gy, 'coffee', spot.label, 8);
      this.say(w, 'Coffee break time! ☕', 2.8);
      studioSound.playCoffee();
      return;
    }

    if (command === 'ping_pong') {
      const spotL = OFFICE_SPOTS.find((s) => s.id === 'pingpong_l')!;
      const spotR = OFFICE_SPOTS.find((s) => s.id === 'pingpong_r')!;
      this.walkWorkerTo(w, spotL.gx, spotL.gy, 'ping_pong', spotL.label, 11);
      this.say(w, 'Anyone up for ping-pong? 🏓', 3.0);
      // Invite an idle coworker to join the rally!
      const partner = this.workers.find(
        (other) => other.id !== w.id && !other.missionWorkingStage && other.activity !== 'ping_pong',
      );
      if (partner) {
        this.walkWorkerTo(partner, spotR.gx, spotR.gy, 'ping_pong', `Playing ping-pong with ${w.persona.name}`, 11);
        this.say(partner, `You're on, ${w.persona.name}!`, 3.0);
        w.partnerId = partner.id;
        partner.partnerId = w.id;
      }
      studioSound.playClick();
    }
  }

  private walkWorkerTo(
    w: SimWorker,
    tx: number,
    ty: number,
    targetActivity: WorkerActivity,
    label: string,
    durationSec: number,
  ): void {
    w.path = findRoomPath(w.gx, w.gy, tx, ty);
    w.activity = 'walking';
    w.targetActivity = targetActivity;
    w.activityLabel = `Walking — ${label}`;
    w.activityTimer = durationSec;
  }

  private say(w: SimWorker, text: string, duration = 3.2): void {
    w.speechText = text;
    w.speechTimer = duration;
    w.lastBanter = text;
  }

  private pickNextAutonomousRoutine(w: SimWorker): void {
    w.partnerId = null;

    // Ciel (Overseer) actively patrols all rooms and checks on the studio!
    if (w.persona.isOverseer) {
      const patrolSpots = OFFICE_SPOTS.filter(
        (s) => s.activity === 'patrol' || s.id === 'coffee' || s.id === 'cat',
      );
      if (Math.random() < 0.25) {
        this.walkWorkerTo(
          w,
          w.persona.homeDesk.gx,
          w.persona.homeDesk.gy,
          'at_desk',
          'Overseeing operations from Reception',
          7 + Math.random() * 5,
        );
      } else {
        const spot = pick(patrolSpots);
        this.walkWorkerTo(
          w,
          spot.gx + (Math.random() - 0.5) * 0.4,
          spot.gy + (Math.random() - 0.5) * 0.4,
          spot.activity,
          `Overseeing — ${spot.label}`,
          spot.durationMin + Math.random() * (spot.durationMax - spot.durationMin),
        );
      }
      return;
    }

    // Regular workers naturally balance desk work, visiting other departments, and rec room breaks
    const roll = Math.random();
    if (roll < 0.34) {
      this.walkWorkerTo(
        w,
        w.persona.homeDesk.gx,
        w.persona.homeDesk.gy,
        'at_desk',
        `Working at ${w.persona.title} desk`,
        8 + Math.random() * 7,
      );
      return;
    }

    // Try pairing up for ping-pong if one player is waiting at ping-pong!
    const waitingPong = this.workers.find(
      (o) => o.id !== w.id && o.activity === 'ping_pong' && !o.partnerId,
    );
    if (waitingPong && roll < 0.58) {
      const spotR = OFFICE_SPOTS.find((s) => s.id === 'pingpong_r')!;
      this.walkWorkerTo(w, spotR.gx, spotR.gy, 'ping_pong', `Playing ping-pong with ${waitingPong.persona.name}`, 10);
      w.partnerId = waitingPong.id;
      waitingPong.partnerId = w.id;
      return;
    }

    const spot = pick(OFFICE_SPOTS);
    const jitterX = spot.activity === 'ping_pong' ? 0 : (Math.random() - 0.5) * 0.35;
    const jitterY = spot.activity === 'ping_pong' ? 0 : (Math.random() - 0.5) * 0.35;
    this.walkWorkerTo(
      w,
      spot.gx + jitterX,
      spot.gy + jitterY,
      spot.activity,
      spot.label,
      spot.durationMin + Math.random() * (spot.durationMax - spot.durationMin),
    );
  }

  update(dt: number, mission: Mission | null): void {
    if (this.cat.happyTimer > 0) {
      this.cat.happyTimer = Math.max(0, this.cat.happyTimer - dt);
    }

    // 1. Sync active mission stages -> pull assigned department workers straight back to desk!
    const runningStage =
      mission && (mission.status === 'running' || mission.status === 'paused')
        ? mission.currentStage
        : null;

    for (const w of this.workers) {
      if (w.speechTimer > 0) {
        w.speechTimer = Math.max(0, w.speechTimer - dt);
        if (w.speechTimer === 0) w.speechText = null;
      }

      const assignedNow =
        runningStage && runningStage !== 'approval' && w.persona.stageKeys.includes(runningStage)
          ? runningStage
          : null;

      w.missionWorkingStage = assignedNow;

      if (assignedNow) {
        const distHome = Math.hypot(w.gx - w.persona.homeDesk.gx, w.gy - w.persona.homeDesk.gy);
        if (distHome > 0.25 && w.targetActivity !== 'working_mission') {
          this.walkWorkerTo(
            w,
            w.persona.homeDesk.gx,
            w.persona.homeDesk.gy,
            'working_mission',
            `Running Stage: ${assignedNow.replace('_', ' ')}`,
            999,
          );
          this.say(w, pick(w.persona.workLines), 3.0);
        } else if (distHome <= 0.25) {
          w.gx = w.persona.homeDesk.gx;
          w.gy = w.persona.homeDesk.gy;
          w.path = [];
          w.activity = 'working_mission';
          w.activityLabel = `Executing ${assignedNow.replace('_', ' ')} stage`;
          w.energy = Math.max(30, w.energy - dt * 0.4);
        }
      } else if (w.activity === 'working_mission' || w.targetActivity === 'working_mission') {
        // Stage completed! Celebrate and take a natural break
        w.targetActivity = 'at_desk';
        w.activity = 'at_desk';
        w.activityTimer = 2.0;
        w.mood = Math.min(100, w.mood + 8);
      }

      // 2. Advance A* walking movement
      if (w.path.length > 0) {
        const next = w.path[0];
        const dx = next.gx - w.gx;
        const dy = next.gy - w.gy;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dx) > 0.02) w.facingLeft = dx < 0;
        const speed = w.missionWorkingStage ? 3.2 : 1.95;
        if (dist <= speed * dt + 0.04) {
          w.gx = next.gx;
          w.gy = next.gy;
          w.path.shift();
          if (w.path.length === 0) {
            w.activity = w.targetActivity;
            if (w.activity === 'pet_cat') {
              this.cat.happyTimer = 2.5;
              this.say(w, 'Good kitty, Mochi! ♥', 2.6);
            } else if (w.activity === 'coffee') {
              w.energy = Math.min(100, w.energy + 18);
              this.say(w, 'Fresh roast! ☕', 2.4);
            } else if (w.activity === 'arcade') {
              w.mood = Math.min(100, w.mood + 12);
              this.say(w, '1UP! 🕹', 2.4);
            } else if (w.persona.isOverseer && w.activity === 'patrol' && w.persona.overseerCheckLines) {
              this.say(w, pick(w.persona.overseerCheckLines), 3.0);
            }
          }
        } else {
          w.gx += (dx / dist) * speed * dt;
          w.gy += (dy / dist) * speed * dt;
        }
      } else if (!w.missionWorkingStage) {
        // Tick current activity timer, then pick next room/activity naturally
        w.activityTimer -= dt;
        if (w.activity === 'lounge' || w.activity === 'coffee') {
          w.energy = Math.min(100, w.energy + dt * 2.0);
        }
        if (w.activityTimer <= 0) {
          this.pickNextAutonomousRoutine(w);
        }
      }
    }

    // 3. Ping-Pong rally animation when 2 coworkers are at the table
    const pongPlayers = this.workers.filter((w) => w.activity === 'ping_pong');
    this.pingPong.active = pongPlayers.length >= 2;
    if (this.pingPong.active) {
      this.pingPong.ballT += dt * 2.8;
      this.pingPong.soundCooldown -= dt;
      if (this.pingPong.soundCooldown <= 0) {
        this.pingPong.soundCooldown = 0.72;
        studioSound.playPingPong();
      }
    }

    // 4. Pairwise Coworker Banter when two agents are near each other!
    this.socialCheckTimer -= dt;
    if (this.socialCheckTimer <= 0) {
      this.socialCheckTimer = 3.2;
      for (let i = 0; i < this.workers.length; i++) {
        for (let j = i + 1; j < this.workers.length; j++) {
          const a = this.workers[i];
          const b = this.workers[j];
          if (a.speechText || b.speechText) continue;
          const dist = Math.hypot(a.gx - b.gx, a.gy - b.gy);
          if (dist < 1.85 && Math.random() < 0.45) {
            const lineA = a.persona.isOverseer && a.persona.overseerCheckLines
              ? pick(a.persona.overseerCheckLines)
              : pick(a.persona.chatLines);
            this.say(a, lineA, 3.4);
            a.mood = Math.min(100, a.mood + 3);
            b.mood = Math.min(100, b.mood + 3);
            setTimeout(() => {
              if (!b.speechText) {
                this.say(b, pick(b.persona.chatLines), 3.0);
              }
            }, 950);
            return;
          }
        }
      }
    }
  }
}
