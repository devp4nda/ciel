import type {
  AccountProfile,
  ApprovalDecisionRequest,
  CreateProfileRequest,
  CreateProjectRequest,
  Mission,
  OfficeEvent,
  OfficeSnapshot,
  PipelineStageKey,
  Project,
  ProjectDetailResponse,
  ProjectMessage,
  SendProjectMessageRequest,
  StartMissionRequest,
  UndoConflict,
  UpdateProjectContextRequest,
  UpdateProjectRequest,
} from '@mao/shared';

// Strictly volatile in-memory session credential (never stored in Web Storage, URLs, or console)
let sessionToken: string | null = null;
let sessionExpiresAtMs = 0;
let inflightTokenPromise: Promise<string> | null = null;

async function fetchSessionCredential(forceNew = false): Promise<string> {
  const now = Date.now();
  if (!forceNew && sessionToken && now < sessionExpiresAtMs - 60_000) {
    return sessionToken;
  }

  if (!forceNew && inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    if (window.desktopOffice?.getSessionToken) {
      const issued = await window.desktopOffice.getSessionToken();
      sessionToken = issued.token;
      sessionExpiresAtMs = Date.parse(issued.expiresAt) || Date.now() + 10 * 60_000;
      return issued.token;
    }

    // Browser dev-server mode only (when running Vite dev origin outside Electron)
    if (sessionToken && !forceNew) {
      const res = await fetch('/api/session/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: '{}',
      });
      if (res.ok) {
        const refreshed = (await res.json()) as { token: string; expiresAt: string };
        sessionToken = refreshed.token;
        sessionExpiresAtMs = Date.parse(refreshed.expiresAt) || Date.now() + 10 * 60_000;
        return refreshed.token;
      }
    }

    const devRes = await fetch('/api/dev/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Ciel-Client': 'dev-ui',
      },
      body: '{}',
    });
    if (!devRes.ok) {
      const errBody = (await devRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Unable to authenticate session (${devRes.status})`);
    }
    const devIssued = (await devRes.json()) as { token: string; expiresAt: string };
    sessionToken = devIssued.token;
    sessionExpiresAtMs = Date.parse(devIssued.expiresAt) || Date.now() + 10 * 60_000;
    return devIssued.token;
  })();

  try {
    return await inflightTokenPromise;
  } finally {
    inflightTokenPromise = null;
  }
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly conflicts?: UndoConflict[],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function jsonRequest<T>(url: string, init?: RequestInit, retried = false): Promise<T> {
  const token = await fetchSessionCredential(false);
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401 && !retried) {
    sessionToken = null;
    sessionExpiresAtMs = 0;
    await fetchSessionCredential(true);
    return jsonRequest<T>(url, init, true);
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string; conflicts?: UndoConflict[] };
  if (!res.ok) {
    throw new ApiRequestError(data.error || `Request failed (${res.status})`, res.status, data.conflicts);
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
  resumeMissionAfterLimit: (missionId: string) =>
    jsonRequest<Mission>(`/api/missions/${encodeURIComponent(missionId)}/resume-after-limit`, {
      method: 'POST',
      body: '{}',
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
  listProjects: () => jsonRequest<Project[]>('/api/projects'),
  createProject: (req: CreateProjectRequest) =>
    jsonRequest<Project>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(req),
    }),
  getProjectDetail: (projectId: string) =>
    jsonRequest<ProjectDetailResponse>(`/api/projects/${encodeURIComponent(projectId)}`),
  updateProject: (projectId: string, patch: UpdateProjectRequest) =>
    jsonRequest<Project>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  updateProjectContext: (projectId: string, patch: UpdateProjectContextRequest) =>
    jsonRequest<{ project: Project; contextPreview: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/context`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  deleteProject: (projectId: string) =>
    jsonRequest<{ deleted: true; remainingProjects: Project[] }>(
      `/api/projects/${encodeURIComponent(projectId)}`,
      { method: 'DELETE' },
    ),
  sendProjectMessage: (projectId: string, req: SendProjectMessageRequest) =>
    jsonRequest<{ userMessage: ProjectMessage; assistantMessage: ProjectMessage; mission: Mission | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(req),
      },
    ),
  cancelProjectTurn: (projectId: string) =>
    jsonRequest<{ cancelled: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/cancel`, {
      method: 'POST',
      body: '{}',
    }),
};

export function connectOfficeWebSocket(
  onEvent: (event: OfficeEvent) => void,
  onConnectionChange: (connected: boolean) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed) return;
    let token: string;
    try {
      token = await fetchSessionCredential(false);
    } catch {
      onConnectionChange(false);
      if (!closed) {
        retryTimer = setTimeout(() => void connect(), 2000);
      }
      return;
    }
    if (closed) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Token is NEVER placed in the WebSocket URL query string; sent cleanly in the first frame.
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      ws?.send(JSON.stringify({ type: 'auth', token }));
    };

    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as OfficeEvent;
        if (parsed.type === 'auth.ok') {
          onConnectionChange(true);
          return;
        }
        onEvent(parsed);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      onConnectionChange(false);
      if (!closed) {
        sessionToken = null;
        retryTimer = setTimeout(() => void connect(), 1800);
      }
    };

    ws.onerror = () => {
      ws?.close();
    };
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close();
  };
}
