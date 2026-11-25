import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOfficeServer, type OfficeAppContext } from '../app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODEX_TEST_DOUBLE = path.resolve(__dirname, '../../../desktop/scripts/codex-test-double.mjs');

interface CapturedInvocation {
  kind: string;
  argv: string[];
  codexHome: string;
  readsStdin?: boolean;
  promptText?: string;
}

describe('Project workspaces, portable Context Pack, and account-switch continuity', () => {
  let tmpDataDir: string;
  let tmpWs: string;
  let captureFile: string;
  let ctx: OfficeAppContext;
  let baseUrl: string;
  let headers: Record<string, string>;

  beforeEach(async () => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-proj-data-'));
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-proj-ws-'));
    captureFile = path.join(tmpDataDir, 'codex-capture.jsonl');
    fs.writeFileSync(path.join(tmpWs, 'README.md'), '# Sample Project\n', 'utf8');

    process.env.CIEL_TEST_CODEX_CAPTURE_FILE = captureFile;
    ctx = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpDataDir,
      defaultWorkspacePath: tmpWs,
      codexExecutable: CODEX_TEST_DOUBLE,
    });
    const addr = await ctx.app.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = addr;
    const issued = ctx.issueSessionToken();
    headers = {
      Authorization: `Bearer ${issued.token}`,
      'Content-Type': 'application/json',
    };
  });

  afterEach(async () => {
    delete process.env.CIEL_TEST_CODEX_CAPTURE_FILE;
    await ctx.closeAll();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(tmpWs, { recursive: true, force: true });
  });

  it('rejects unauthenticated project routes and persists project CRUD + Context Pack updates', async () => {
    const unauth = await fetch(`${baseUrl}/api/projects`);
    expect(unauth.status).toBe(401);

    const listRes = await fetch(`${baseUrl}/api/projects`, { headers });
    expect(listRes.status).toBe(200);
    const initialList = (await listRes.json()) as Array<{ id: string }>;
    expect(initialList.length).toBeGreaterThanOrEqual(1);

    const createRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Alpha Migration',
        workspacePath: tmpWs,
        summary: 'Local-first Electron assistant.',
        decisions: ['SQLite WAL stores project memory locally'],
        activeGoals: ['Preserve context across account switches'],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; name: string };
    expect(created.name).toBe('Alpha Migration');

    const patchCtx = await fetch(`${baseUrl}/api/projects/${created.id}/context`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        decisions: [
          'SQLite WAL stores project memory locally',
          'All disk writes go through Diff Review Vault',
        ],
      }),
    });
    expect(patchCtx.status).toBe(200);
    const updatedBody = (await patchCtx.json()) as { contextPreview: string };
    expect(updatedBody.contextPreview).toContain('Alpha Migration');
    expect(updatedBody.contextPreview).toContain('All disk writes go through Diff Review Vault');

    const delRes = await fetch(`${baseUrl}/api/projects/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: headers.Authorization },
    });
    expect(delRes.status).toBe(200);
  });

  it('carries Project Summary, Key Decisions, Active Goals, and Turn 1 history across ChatGPT Plus account switches', async () => {
    // Authenticate both plus-1 and plus-2 against the controlled Codex test double
    await fetch(`${baseUrl}/api/profiles/plus-1/refresh`, { method: 'POST', headers, body: '{}' });
    await fetch(`${baseUrl}/api/profiles/plus-2/refresh`, { method: 'POST', headers, body: '{}' });

    const createRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Context Transfer Project',
        workspacePath: tmpWs,
        summary: 'Core billing service rewrite in strict TypeScript.',
        decisions: ['Use idempotent webhook keys'],
        activeGoals: ['Finish ledger reconciliation design'],
      }),
    });
    const project = (await createRes.json()) as { id: string };

    // Turn 1 on Account #1 (plus-1)
    const turn1Res = await fetch(`${baseUrl}/api/projects/${project.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: 'TURN1_TOKEN: Should ledger postings lock per-account?',
        runtimeMode: 'codex',
        leadMode: 'direct_chat',
        webSearchEnabled: false,
      }),
    });
    expect(turn1Res.status).toBe(201);

    // Wait for streaming Lead reply to finish
    for (let i = 0; i < 40; i++) {
      const detail = (await fetch(`${baseUrl}/api/projects/${project.id}`, { headers }).then((r) =>
        r.json(),
      )) as { messages: Array<{ status: string }> };
      if (detail.messages.length >= 2 && detail.messages.every((m) => m.status === 'completed')) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // Switch active subscription account from plus-1 -> plus-2
    const switchRes = await fetch(`${baseUrl}/api/profiles/plus-2/activate`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    expect(switchRes.status).toBe(200);

    // Turn 2 on Account #2 (plus-2)
    const turn2Res = await fetch(`${baseUrl}/api/projects/${project.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: 'TURN2_TOKEN: Continue the reconciliation plan we discussed.',
        runtimeMode: 'codex',
        leadMode: 'direct_chat',
        webSearchEnabled: false,
      }),
    });
    expect(turn2Res.status).toBe(201);

    for (let i = 0; i < 40; i++) {
      const detail = (await fetch(`${baseUrl}/api/projects/${project.id}`, { headers }).then((r) =>
        r.json(),
      )) as { messages: Array<{ status: string; profileId: string | null }> };
      if (detail.messages.length >= 4 && detail.messages.every((m) => m.status === 'completed')) {
        expect(detail.messages[1].profileId).toBe('plus-1');
        expect(detail.messages[3].profileId).toBe('plus-2');
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    const lines = fs
      .readFileSync(captureFile, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as CapturedInvocation)
      .filter((item) => item.kind === 'exec');

    expect(lines).toHaveLength(2);
    expect(lines[0].codexHome).toMatch(/plus-1$/);
    expect(lines[1].codexHome).toMatch(/plus-2$/);
    expect(lines[1].readsStdin).toBe(true);
    expect(lines[1].promptText).toContain('Core billing service rewrite in strict TypeScript.');
    expect(lines[1].promptText).toContain('Use idempotent webhook keys');
    expect(lines[1].promptText).toContain('Finish ledger reconciliation design');
    expect(lines[1].promptText).toContain('TURN1_TOKEN');
    expect(lines[1].promptText).toContain('TURN2_TOKEN');
  });

  it('delegates edit requests to Engineering Bay via Diff Review and posts settled digests back to the project', async () => {
    await fetch(`${baseUrl}/api/profiles/plus-1/refresh`, { method: 'POST', headers, body: '{}' });

    const projects = (await fetch(`${baseUrl}/api/projects`, { headers }).then((r) => r.json())) as Array<{
      id: string;
    }>;
    const projectId = projects[0].id;

    const sendRes = await fetch(`${baseUrl}/api/projects/${projectId}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: 'Update src/note.ts with a clean greeting helper.',
        runtimeMode: 'codex',
        leadMode: 'quick_edit',
        webSearchEnabled: false,
      }),
    });
    expect(sendRes.status).toBe(201);
    const body = (await sendRes.json()) as {
      mission: { id: string; projectId: string; resolvedMode: string };
    };
    expect(body.mission).toBeTruthy();
    expect(body.mission.projectId).toBe(projectId);
    expect(body.mission.resolvedMode).toBe('quick_edit');

    interface PolledMission {
      status: string;
      stagedChanges: Array<{ id: string; relativePath: string }>;
    }
    let missionState: PolledMission | undefined;
    for (let i = 0; i < 40; i++) {
      const current = (await fetch(`${baseUrl}/api/missions/${body.mission.id}`, { headers }).then((r) =>
        r.json(),
      )) as PolledMission;
      missionState = current;
      if (current.status === 'waiting_approval') break;
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(missionState?.status).toBe('waiting_approval');
    expect(missionState?.stagedChanges.length).toBeGreaterThan(0);

    // Confirm zero bytes written before approval & settled waiting_approval summary saved into project chat
    const targetFile = path.join(tmpWs, missionState!.stagedChanges[0].relativePath);
    expect(fs.existsSync(targetFile)).toBe(false);

    const detail = (await fetch(`${baseUrl}/api/projects/${projectId}`, { headers }).then((r) =>
      r.json(),
    )) as { messages: Array<{ content: string; missionId: string | null }>; contextPreview: string };
    expect(detail.messages.some((m) => m.missionId === body.mission.id && m.content.includes('Diff Review Ready'))).toBe(true);
    expect(detail.contextPreview).toContain('Recent Delegated Task Digests');
  });
});
