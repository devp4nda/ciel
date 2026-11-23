import type {
  AccountProfile,
  ApprovalDecisionRequest,
  CreateProfileRequest,
  Mission,
  OfficeEvent,
  OfficeSnapshot,
  PipelineStageKey,
  StartMissionRequest,
} from '@mao/shared';

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const officeApi = {
  getHealth: () => jsonRequest<{ ok: boolean; name: string; defaultWorkspacePath: string }>('/api/health'),
  getSnapshot: () => jsonRequest<OfficeSnapshot>('/api/snapshot'),
  validateWorkspace: (workspacePath: string) =>
    jsonRequest<{ ok: true; resolved: string } | { ok: false; error: string }>('/api/workspace/validate', {
      method: 'POST',
      body: JSON.stringify({ workspacePath }),
    }),
  getWorkspaceTree: (workspacePath?: string) =>
    jsonRequest<{ ok: true; resolved: string; entries: string[] }>(
      `/api/workspace/tree${workspacePath ? `?workspacePath=${encodeURIComponent(workspacePath)}` : ''}`,
    ),
  createProfile: (req: CreateProfileRequest) =>
    jsonRequest<AccountProfile>('/api/profiles', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
  updateProfile: (
    id: string,
    patch: Partial<{ label: string; department: string; assignedStages: PipelineStageKey[]; model: string }>,
  ) =>
    jsonRequest<AccountProfile>(`/api/profiles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  loginProfile: (id: string) =>
    jsonRequest<{ started: boolean; message: string }>(`/api/profiles/${encodeURIComponent(id)}/login`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  activateProfile: (id: string) =>
    jsonRequest<AccountProfile>(`/api/profiles/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  refreshProfile: (id: string) =>
    jsonRequest<AccountProfile>(`/api/profiles/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  disconnectProfile: (id: string) =>
    jsonRequest<AccountProfile>(`/api/profiles/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  startMission: (req: StartMissionRequest) =>
    jsonRequest<Mission>('/api/missions', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
  listMissions: () =>
    jsonRequest<{
      missions: OfficeSnapshot['recentMissions'];
      completedCount: number;
    }>('/api/missions'),
  getMission: (id: string) => jsonRequest<Mission>(`/api/missions/${encodeURIComponent(id)}`),
  pauseMission: () => jsonRequest<Mission>('/api/missions/pause', { method: 'POST', body: '{}' }),
  resumeMission: () => jsonRequest<Mission>('/api/missions/resume', { method: 'POST', body: '{}' }),
  cancelMission: () => jsonRequest<Mission>('/api/missions/cancel', { method: 'POST', body: '{}' }),
  resumeMissionWithAccount: (missionId: string, profileId: string) =>
    jsonRequest<Mission>(`/api/missions/${encodeURIComponent(missionId)}/resume-with-account`, {
      method: 'POST',
      body: JSON.stringify({ profileId }),
    }),
  submitApproval: (missionId: string, req: ApprovalDecisionRequest) =>
    jsonRequest<Mission>(`/api/missions/${encodeURIComponent(missionId)}/approval`, {
      method: 'POST',
      body: JSON.stringify(req),
    }),
  undoMissionApply: (missionId: string) =>
    jsonRequest<{ mission: Mission; restoredPaths: string[] }>(
      `/api/missions/${encodeURIComponent(missionId)}/undo`,
      { method: 'POST', body: '{}' },
    ),
};

export function connectOfficeWebSocket(
  onEvent: (event: OfficeEvent) => void,
  onConnectionChange: (connected: boolean) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => onConnectionChange(true);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as OfficeEvent;
        onEvent(parsed);
      } catch {
        // Ignore malformed message
      }
    };
    ws.onclose = () => {
      onConnectionChange(false);
      if (!closed) {
        retryTimer = setTimeout(connect, 1800);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close();
  };
}
