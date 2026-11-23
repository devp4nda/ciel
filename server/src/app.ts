import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type {
  ApprovalDecisionRequest,
  CreateProfileRequest,
  OfficeEvent,
  PipelineStageKey,
  ResumeWithAccountRequest,
  StartMissionRequest,
} from '@mao/shared';
import { OfficeStore } from './db/store.js';
import { OfficeEventBus } from './events/bus.js';
import { PipelineOrchestrator } from './orchestrator/pipeline.js';
import {
  CodexProfileManager,
  defaultCommandRunner,
  type CommandRunner,
} from './profiles/manager.js';
import type { AgentRuntimeAdapter } from './runtimes/adapter.js';
import { CodexCliAdapter } from './runtimes/codexCli.js';
import { MockSimulationAdapter } from './runtimes/mockSim.js';
import { listWorkspaceTree, validateWorkspaceRoot } from './tools/workspace.js';

export interface ServerOptions {
  dbPath: string;
  dataDir: string;
  defaultWorkspacePath: string;
  staticClientDir?: string;
  commandRunner?: CommandRunner;
  mockStepDelayMs?: number;
  adaptersOverride?: Partial<Record<'codex' | 'mock', AgentRuntimeAdapter>>;
}

export interface OfficeAppContext {
  app: FastifyInstance;
  store: OfficeStore;
  bus: OfficeEventBus;
  profileManager: CodexProfileManager;
  orchestrator: PipelineOrchestrator;
  closeAll: () => Promise<void>;
}

export async function createOfficeServer(options: ServerOptions): Promise<OfficeAppContext> {
  const store = new OfficeStore({ dbPath: options.dbPath, dataDir: options.dataDir });
  const runner = options.commandRunner ?? defaultCommandRunner;

  const bus = new OfficeEventBus(store);
  const profileManager = new CodexProfileManager(store, bus, runner);
  const orchestrator = new PipelineOrchestrator(store, bus, {
    codex: options.adaptersOverride?.codex ?? new CodexCliAdapter(),
    mock: options.adaptersOverride?.mock ?? new MockSimulationAdapter(options.mockStepDelayMs ?? 260),
  });

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  // Health & full snapshot
  app.get('/api/health', async () => ({
    ok: true,
    name: 'Ciel',
    defaultWorkspacePath: path.resolve(options.defaultWorkspacePath),
  }));

  app.get('/api/snapshot', async () => bus.buildSnapshot(orchestrator.getActiveMission()));

  // Workspace path validation & read-only file tree inspection
  app.post('/api/workspace/validate', async (req) => {
    const body = req.body as { workspacePath?: string };
    return validateWorkspaceRoot(body?.workspacePath ?? '');
  });

  app.get('/api/workspace/tree', async (req, reply) => {
    const query = req.query as { workspacePath?: string };
    const target = query.workspacePath || options.defaultWorkspacePath;
    const check = validateWorkspaceRoot(target);
    if (!check.ok) return reply.code(400).send(check);
    return { ok: true, resolved: check.resolved, entries: listWorkspaceTree(check.resolved, 60) };
  });

  // Saved ChatGPT Plus Accounts (1 Active + Standby Backups)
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
      return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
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

  // Missions & 5-Stage Orchestration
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

  app.post('/api/missions/:id/resume-with-account', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const body = req.body as ResumeWithAccountRequest;
      return orchestrator.resumeWithAccount(id, body.profileId);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/:id/approval', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await orchestrator.handleApproval(id, req.body as ApprovalDecisionRequest);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/missions/:id/undo', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return orchestrator.undoLastApply(id);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Real-time WebSocket stream
  app.get('/ws', { websocket: true }, (socket) => {
    const initial: OfficeEvent = {
      type: 'snapshot',
      snapshot: bus.buildSnapshot(orchestrator.getActiveMission()),
    };
    socket.send(JSON.stringify(initial));

    const unsubscribe = bus.subscribe((event) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(event));
      }
    });

    socket.on('close', () => unsubscribe());
    socket.on('error', () => unsubscribe());
  });

  // Optional built frontend static serving (used by Ciel Electron desktop shell)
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
    profileManager.dispose();
    await app.close();
    store.close();
  };

  return { app, store, bus, profileManager, orchestrator, closeAll };
}
