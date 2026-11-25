import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type {
  ApprovalDecisionRequest,
  CreateProfileRequest,
  CreateProjectRequest,
  OfficeEvent,
  PipelineStageKey,
  SendProjectMessageRequest,
  StartMissionRequest,
  UpdateProjectContextRequest,
  UpdateProjectRequest,
} from '@mao/shared';
import { OfficeStore } from './db/store.js';
import { OfficeEventBus } from './events/bus.js';
import { PipelineOrchestrator } from './orchestrator/pipeline.js';
import { ProjectManager } from './orchestrator/projectManager.js';
import {
  CodexProfileManager,
  createDefaultCommandRunner,
  type CommandRunner,
} from './profiles/manager.js';
import type { AgentRuntimeAdapter } from './runtimes/adapter.js';
import { CodexCliAdapter } from './runtimes/codexCli.js';
import type { CodexSpawnFn } from './runtimes/codexLauncher.js';
import { MockSimulationAdapter } from './runtimes/mockSim.js';
import { OriginHostPolicy, SessionAuthManager } from './security/auth.js';
import {
  listWorkspaceTree,
  validateWorkspaceRoot,
  WorkspaceConflictError,
  type BatchWriteHooks,
} from './tools/workspace.js';

export interface ServerOptions {
  dbPath: string;
  dataDir: string;
  defaultWorkspacePath: string;
  staticClientDir?: string;
  commandRunner?: CommandRunner;
  codexExecutable?: string;
  codexSpawnFn?: CodexSpawnFn;
  mockStepDelayMs?: number;
  adaptersOverride?: Partial<Record<'codex' | 'mock', AgentRuntimeAdapter>>;
  writeHooks?: BatchWriteHooks;
  allowedOrigins?: string[];
  devOriginBootstrap?: boolean;
  sessionTtlMs?: number;
}

export interface OfficeAppContext {
  app: FastifyInstance;
  store: OfficeStore;
  bus: OfficeEventBus;
  auth: SessionAuthManager;
  policy: OriginHostPolicy;
  issueSessionToken: () => { token: string; expiresAt: string };
  profileManager: CodexProfileManager;
  orchestrator: PipelineOrchestrator;
  projectManager: ProjectManager;
  closeAll: () => Promise<void>;
}

function hasUrlTokenParam(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl, 'http://127.0.0.1');
    return u.searchParams.has('token') || u.searchParams.has('access_token');
  } catch {
    return false;
  }
}

export async function createOfficeServer(options: ServerOptions): Promise<OfficeAppContext> {
  const defaultWorkspacePath = path.resolve(options.defaultWorkspacePath);
  const store = new OfficeStore({ dbPath: options.dbPath, dataDir: options.dataDir });
  store.ensureDefaultProject(defaultWorkspacePath);
  const runner = options.commandRunner ?? createDefaultCommandRunner(options.codexExecutable);

  const bus = new OfficeEventBus(store, defaultWorkspacePath);
  const auth = new SessionAuthManager(options.sessionTtlMs);
  const policy = new OriginHostPolicy(options.allowedOrigins ?? []);

  const profileManager = new CodexProfileManager(
    store,
    bus,
    runner,
    options.codexSpawnFn,
    options.codexExecutable,
  );
  const adapters: Record<'codex' | 'mock', AgentRuntimeAdapter> = {
    codex:
      options.adaptersOverride?.codex ??
      new CodexCliAdapter({
        codexExecutable: options.codexExecutable,
        spawnFn: options.codexSpawnFn,
      }),
    mock: options.adaptersOverride?.mock ?? new MockSimulationAdapter(options.mockStepDelayMs ?? 260),
  };
  const orchestrator = new PipelineOrchestrator(store, bus, adapters, options.writeHooks);
  const projectManager = new ProjectManager(store, bus, orchestrator, adapters);
  orchestrator.setMissionSettledListener((m) => projectManager.handleMissionSettled(m));

  const app = Fastify({ logger: false });

  app.addHook('onListen', async () => {
    const addr = app.server.address();
    if (addr && typeof addr === 'object') {
      policy.registerBoundAddress(addr.address, addr.port);
    }
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, false);
        return;
      }
      cb(null, policy.isOriginAllowed(origin));
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Ciel-Client'],
  });
  await app.register(websocket);

  // Strict Host, Origin, and Bearer session authentication across HTTP + WS upgrade
  app.addHook('onRequest', async (req, reply) => {
    const rawUrl = req.url ?? '/';
    if (hasUrlTokenParam(rawUrl)) {
      return reply.code(401).send({ error: 'Session credentials must not be passed in URL query parameters.' });
    }

    if (!policy.isHostAllowed(req.headers.host)) {
      return reply.code(403).send({ error: 'Forbidden Host header.' });
    }

    if (!policy.isOriginAllowed(req.headers.origin)) {
      return reply.code(403).send({ error: 'Forbidden Origin header.' });
    }

    const pathname = rawUrl.split('?')[0] ?? '/';

    // Dev browser session bootstrap ONLY when explicitly enabled for dev origin + custom header
    if (pathname === '/api/dev/session') {
      if (
        !options.devOriginBootstrap ||
        req.method !== 'POST' ||
        !policy.hasExplicitAllowedOrigin(req.headers.origin) ||
        req.headers['x-ciel-client'] !== 'dev-ui'
      ) {
        return reply.code(401).send({ error: 'Unauthorized session bootstrap request.' });
      }
      return;
    }

    if (pathname.startsWith('/api/')) {
      const bearer = auth.extractBearerToken(req.headers.authorization);
      if (!auth.verifyToken(bearer)) {
        return reply.code(401).send({ error: 'Unauthorized: valid session token required.' });
      }
    }
  });

  if (options.devOriginBootstrap) {
    app.post('/api/dev/session', async () => auth.issueToken());
  }

  app.post('/api/session/refresh', async () => auth.issueToken());

  // Authenticated Health & full snapshot
  app.get('/api/health', async () => ({
    ok: true,
    name: 'Ciel',
    defaultWorkspacePath,
  }));

  app.get('/api/snapshot', async () => bus.buildSnapshot(orchestrator.getActiveMission()));

  // Workspace path validation & read-only file tree inspection
  app.post('/api/workspace/validate', async (req) => {
    const body = req.body as { workspacePath?: string };
    return validateWorkspaceRoot(body?.workspacePath ?? '');
  });

  app.get('/api/workspace/tree', async (req, reply) => {
    const query = req.query as { workspacePath?: string };
    const target = query.workspacePath || defaultWorkspacePath;
    const check = validateWorkspaceRoot(target);
    if (!check.ok) return reply.code(400).send(check);
    return { ok: true, resolved: check.resolved, entries: listWorkspaceTree(check.resolved, 60) };
  });

  // Saved ChatGPT Plus Accounts (1 Active + Standby slots)
  app.get('/api/profiles', async () => profileManager.list());

  app.post('/api/profiles', async (req, reply) => {
    try {
      const created = profileManager.create(req.body as CreateProfileRequest);
      return reply.code(201).send(created);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/profiles/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const body = req.body as Partial<{
        label: string;
        department: string;
        assignedStages: PipelineStageKey[];
        model: string;
      }>;
      return profileManager.update(id, body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(/not found/i.test(msg) ? 404 : 400).send({ error: msg });
    }
  });

  app.post('/api/profiles/:id/activate', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return profileManager.setActive(id);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/profiles/:id/login', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await profileManager.startInteractiveLogin(id);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/profiles/:id/refresh', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await profileManager.refreshAuthStatus(id);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/profiles/:id/disconnect', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await profileManager.disconnect(id);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Projects, Portable Context Pack & Continuous Ciel Lead Chat
  app.get('/api/projects', async () => projectManager.listProjects());

  app.post('/api/projects', async (req, reply) => {
    try {
      const created = projectManager.createProject(req.body as CreateProjectRequest);
      return reply.code(201).send(created);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return projectManager.getProjectDetail(id);
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return projectManager.updateProject(id, req.body as UpdateProjectRequest);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(/not found/i.test(msg) ? 404 : 400).send({ error: msg });
    }
  });

  app.patch('/api/projects/:id/context', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return projectManager.updateProjectContext(id, req.body as UpdateProjectContextRequest);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(/not found/i.test(msg) ? 404 : 400).send({ error: msg });
    }
  });

  app.delete('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return projectManager.deleteProject(id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(/not found/i.test(msg) ? 404 : 400).send({ error: msg });
    }
  });

  app.post('/api/projects/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const result = await projectManager.sendMessage(id, req.body as SendProjectMessageRequest);
      return reply.code(201).send(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(/not found/i.test(msg) ? 404 : 400).send({ error: msg });
    }
  });

  app.post('/api/projects/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return projectManager.cancelTurn(id);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Missions & Smart-Triaged Pipeline Orchestration
  app.get('/api/missions', async () => ({
    missions: store.listRecentMissions(30),
    completedCount: store.countCompletedMissions(),
  }));

  app.post('/api/missions', async (req, reply) => {
    try {
      const mission = await orchestrator.startMission(req.body as StartMissionRequest);
      return reply.code(201).send(mission);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/missions/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const m = store.getMission(id);
    if (!m) return reply.code(404).send({ error: 'Mission not found' });
    return m;
  });

  app.post('/api/missions/pause', async (_req, reply) => {
    try {
      return orchestrator.pause();
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/resume', async (_req, reply) => {
    try {
      return orchestrator.resume();
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/cancel', async (_req, reply) => {
    try {
      return orchestrator.cancel();
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/:id/resume-after-limit', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return orchestrator.resumeAfterLimit(id);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/:id/approval', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await orchestrator.handleApproval(id, req.body as ApprovalDecisionRequest);
    } catch (err) {
      if (err instanceof WorkspaceConflictError) {
        return reply.code(409).send({ error: err.message, conflicts: err.conflicts });
      }
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/:id/undo', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return orchestrator.undoLastApply(id);
    } catch (err) {
      if (err instanceof WorkspaceConflictError) {
        return reply.code(409).send({ error: err.message, conflicts: err.conflicts });
      }
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Real-time WebSocket stream with strict Origin/Host check + first-frame token auth
  app.get('/ws', { websocket: true }, (socket, req) => {
    if (
      hasUrlTokenParam(req.url ?? '') ||
      !policy.isHostAllowed(req.headers.host) ||
      !policy.isOriginAllowed(req.headers.origin)
    ) {
      socket.close(1008, 'Forbidden WebSocket origin or credentials in URL');
      return;
    }

    let authenticated = false;
    let unsubscribe: (() => void) | null = null;

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        socket.close(1008, 'Authentication timeout');
      }
    }, 3000);

    const cleanup = () => {
      clearTimeout(authTimer);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      let msg: { type?: unknown; token?: unknown };
      try {
        msg = JSON.parse(raw.toString()) as { type?: unknown; token?: unknown };
      } catch {
        socket.close(1008, 'Malformed WebSocket message');
        return;
      }

      if (!authenticated) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string' || !auth.verifyToken(msg.token)) {
          socket.close(1008, 'Unauthorized WebSocket session');
          return;
        }
        authenticated = true;
        clearTimeout(authTimer);

        socket.send(JSON.stringify({ type: 'auth.ok', expiresAt: new Date(Date.now() + 60_000).toISOString() } satisfies OfficeEvent));
        const initial: OfficeEvent = {
          type: 'snapshot',
          snapshot: bus.buildSnapshot(orchestrator.getActiveMission()),
        };
        socket.send(JSON.stringify(initial));

        unsubscribe = bus.subscribe((event) => {
          if (authenticated && socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(event));
          }
        });
        return;
      }

      if (msg.type === 'auth.refresh') {
        if (typeof msg.token !== 'string' || !auth.verifyToken(msg.token)) {
          socket.close(1008, 'Invalid refreshed WebSocket token');
        }
      }
    });

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  // Static compiled frontend shell ONLY (zero secrets/data in static HTML/JS/CSS)
  if (options.staticClientDir && fs.existsSync(options.staticClientDir)) {
    const staticRoot = path.resolve(options.staticClientDir);
    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    };

    const sendStaticFile = (fullPath: string, reply: { type: (t: string) => unknown; send: (b: Buffer) => unknown }) => {
      const ext = path.extname(fullPath).toLowerCase();
      reply.type(mimeTypes[ext] ?? 'application/octet-stream');
      return reply.send(fs.readFileSync(fullPath));
    };

    app.get('/', async (_req, reply) => {
      const indexFile = path.join(staticRoot, 'index.html');
      if (!fs.existsSync(indexFile)) return reply.code(404).send({ error: 'Frontend bundle not found.' });
      return sendStaticFile(indexFile, reply);
    });

    app.get('/*', async (req, reply) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0] ?? '/');
      if (urlPath.startsWith('/api/') || urlPath === '/ws') {
        return reply.code(404).send({ error: 'Not found' });
      }
      const rel = urlPath.replace(/^\/+/, '');
      const candidate = path.resolve(staticRoot, rel);
      const relCheck = path.relative(staticRoot, candidate);
      if (
        !relCheck.startsWith('..') &&
        !path.isAbsolute(relCheck) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        return sendStaticFile(candidate, reply);
      }
      const indexFile = path.join(staticRoot, 'index.html');
      if (fs.existsSync(indexFile)) {
        return sendStaticFile(indexFile, reply);
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  const closeAll = async () => {
    projectManager.dispose();
    profileManager.dispose();
    await app.close();
    store.close();
  };

  return {
    app,
    store,
    bus,
    auth,
    policy,
    issueSessionToken: () => auth.issueToken(),
    profileManager,
    orchestrator,
    projectManager,
    closeAll,
  };
}
