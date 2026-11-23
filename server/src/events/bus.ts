import crypto from 'node:crypto';
import type {
  AccountProfile,
  FeedEntry,
  Mission,
  OfficeEvent,
  OfficePacketEvent,
  OfficeSnapshot,
  PacketKind,
} from '@mao/shared';
import type { OfficeStore } from '../db/store.js';

type Listener = (event: OfficeEvent) => void;

export class OfficeEventBus {
  private listeners = new Set<Listener>();

  constructor(
    private store: OfficeStore,
    private defaultWorkspacePath = '',
  ) {}

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  broadcast(event: OfficeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore broken socket listeners
      }
    }
  }

  emitProfiles(profiles: AccountProfile[], activeProfileId: string | null): void {
    this.broadcast({ type: 'profiles.updated', profiles, activeProfileId });
  }

  emitMission(mission: Mission): void {
    this.broadcast({ type: 'mission.updated', mission });
  }

  emitStream(missionId: string, agentId: string, chunk: string, tokensEstimated: number): void {
    this.broadcast({ type: 'agent.stream', missionId, agentId, chunk, tokensEstimated });
  }

  emitPacket(fromNodeId: string, toNodeId: string, kind: PacketKind, label: string): OfficePacketEvent {
    const packet: OfficePacketEvent = {
      id: `pkt-${crypto.randomUUID().slice(0, 8)}`,
      fromNodeId,
      toNodeId,
      kind,
      label,
      createdAt: new Date().toISOString(),
    };
    this.broadcast({ type: 'office.packet', packet });
    return packet;
  }

  emitFeed(
    tag: string,
    message: string,
    nodeId: string,
    level: FeedEntry['level'] = 'info',
  ): FeedEntry {
    const entry: FeedEntry = {
      id: `evt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      tag,
      message,
      nodeId,
      level,
    };
    this.store.addFeedEntry(entry);
    this.broadcast({ type: 'feed.entry', entry });
    return entry;
  }

  buildSnapshot(activeMission: Mission | null): OfficeSnapshot {
    const profiles = this.store.listProfiles();
    const active = this.store.getActiveProfile();
    return {
      defaultWorkspacePath: this.defaultWorkspacePath,
      profiles,
      activeProfileId: active?.id ?? null,
      activeMission: activeMission ?? this.store.getLatestMission(),
      recentMissions: this.store.listRecentMissions(20),
      completedMissionsCount: this.store.countCompletedMissions(),
      feed: this.store.listFeedEntries(50),
    };
  }
}
