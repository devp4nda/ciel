import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Mission } from '@mao/shared';
import { createOfficeServer, type OfficeAppContext } from '../app.js';
import type { AgentRuntimeAdapter } from '../runtimes/adapter.js';
import { atomicWriteFileSync } from '../tools/workspace.js';
import { FakeCodexAdapter } from './helpers/fakeCodexAdapter.js';

async function waitForStatus(
  ctx: OfficeAppContext,
  missionId: string,
  expected: Mission['status'],
  timeoutMs = 5000,
): Promise<Mission> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const m = ctx.store.getMission(missionId);
    if (m && m.status === expected) return m;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for mission ${missionId} to reach status ${expected}`);
}

describe('pipeline orchestration, strict diff approvals, conflict-safe undo & same-profile usage limit resume', () => {
  let tmpData: string;
  let tmpWs: string;
  let serverCtx: OfficeAppContext;
  let authHeaders: Record<string, string>;

  beforeEach(async () => {
    tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-data-'));
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-target-'));
    fs.writeFileSync(path.join(tmpWs, 'README.md'), '# Sample Target\n', 'utf8');

    serverCtx = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      adapterOverride: new FakeCodexAdapter(5),
      commandRunner: async () => ({ ok: false, stdout: '', stderr: 'not installed' }),
    });
    serverCtx.store.updateProfile('plus-1', { authStatus: 'authenticated' });
    const { token } = serverCtx.issueSessionToken();
    authHeaders = { Authorization: `Bearer ${token}` };
  });

  afterEach(async () => {
    await serverCtx.closeAll();
    fs.rmSync(tmpData, { recursive: true, force: true });
    fs.rmSync(tmpWs, { recursive: true, force: true });
  });

  it('runs Stages 1-4, pauses at Stage 5, rejects malformed/empty misuses safely, and supports Revise -> Approve -> Undo', async () => {
    const startRes = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Build a clean task queue helper',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        webSearchEnabled: true,
      },
    });
    expect(startRes.statusCode).toBe(201);
    const created = startRes.json() as Mission;

    const waiting = await waitForStatus(serverCtx, created.id, 'waiting_approval');
    expect(waiting.stages.slice(0, 4).every((s) => s.status === 'completed')).toBe(true);
    expect(waiting.activeAccountId).toBe('plus-1');
    expect(waiting.stagedChanges.length).toBe(2);
    expect(fs.existsSync(path.join(tmpWs, 'office-deliverables'))).toBe(false);

    // Malformed approvals must fail closed (400) without applying files
    const missingIds = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: { decision: 'approve' },
    });
    expect(missingIds.statusCode).toBe(400);

    const unknownId = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: { decision: 'approve', approvedChangeIds: ['nonexistent-id'] },
    });
    expect(unknownId.statusCode).toBe(400);

    const dupId = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: {
        decision: 'approve',
        approvedChangeIds: [waiting.stagedChanges[0].id, waiting.stagedChanges[0].id],
      },
    });
    expect(dupId.statusCode).toBe(400);

    // Revise -> Stage 4 -> Stage 5
    const reviseRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: { decision: 'revise', feedback: 'Include explicit revision comment' },
    });
    expect(reviseRes.statusCode).toBe(200);

    const revisedWaiting = await waitForStatus(serverCtx, created.id, 'waiting_approval');
    expect(revisedWaiting.revisionCount).toBe(1);
    expect(
      revisedWaiting.stagedChanges.some((c) =>
        (c.proposedContent ?? '').includes('Include explicit revision comment'),
      ),
    ).toBe(true);

    // Approve & apply writes explicitly by ID
    const approveRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: {
        decision: 'approve',
        approvedChangeIds: revisedWaiting.stagedChanges.map((c) => c.id),
      },
    });
    expect(approveRes.statusCode).toBe(200);
    const completed = approveRes.json() as Mission;
    expect(completed.status).toBe('completed');
    expect(completed.hasUndoBackup).toBe(true);

    for (const chg of revisedWaiting.stagedChanges) {
      expect(fs.existsSync(path.join(tmpWs, chg.relativePath))).toBe(true);
    }

    // Archive counter reflects completed mission
    const archiveRes = await serverCtx.app.inject({
      method: 'GET',
      url: '/api/missions',
      headers: authHeaders,
    });
    expect(archiveRes.statusCode).toBe(200);
    const archive = archiveRes.json() as { missions: Mission[]; completedCount: number };
    expect(archive.completedCount).toBe(1);
    expect(archive.missions.some((m) => m.id === created.id && m.status === 'completed')).toBe(true);

    // Conflict-aware Undo preserves user edits (409) when file modified post-apply, then succeeds once clean
    const firstFile = path.join(tmpWs, revisedWaiting.stagedChanges[0].relativePath);
    const appliedContent = fs.readFileSync(firstFile, 'utf8');
    fs.writeFileSync(firstFile, `${appliedContent}\n// user manual edit\n`, 'utf8');

    const conflictUndo = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/undo`,
      headers: authHeaders,
      payload: {},
    });
    expect(conflictUndo.statusCode).toBe(409);
    expect(fs.readFileSync(firstFile, 'utf8')).toContain('user manual edit');

    // Restore exact Ciel-written content and verify clean Undo removes files
    fs.writeFileSync(firstFile, appliedContent, 'utf8');
    const undoRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/undo`,
      headers: authHeaders,
      payload: {},
    });
    expect(undoRes.statusCode).toBe(200);
    for (const chg of revisedWaiting.stagedChanges) {
      expect(fs.existsSync(path.join(tmpWs, chg.relativePath))).toBe(false);
    }
  });

  it('applies ZERO files when approvedChangeIds is an explicit empty array', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Fix typo in README.md',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        workflowMode: 'auto',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Mission;
    const waiting = await waitForStatus(serverCtx, created.id, 'waiting_approval');

    const emptyApprove = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: { decision: 'approve', approvedChangeIds: [] },
    });
    expect(emptyApprove.statusCode).toBe(200);
    const done = emptyApprove.json() as Mission;
    expect(done.status).toBe('completed');
    expect(done.hasUndoBackup).toBe(false);
    expect(done.stagedChanges.every((c) => c.status === 'rejected')).toBe(true);
    for (const chg of waiting.stagedChanges) {
      expect(fs.existsSync(path.join(tmpWs, chg.relativePath))).toBe(false);
    }
  });

  it('recovers cleanly when approval batch fails mid-write after the first file', async () => {
    let writeCalls = 0;
    const partialCtx = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      adapterOverride: new FakeCodexAdapter(5),
      commandRunner: async () => ({ ok: false, stdout: '', stderr: 'not installed' }),
      writeHooks: {
        writeFile: (fullPath, content) => {
          writeCalls += 1;
          if (writeCalls === 2) {
            throw new Error('Injected IO failure on second file');
          }
          atomicWriteFileSync(fullPath, content);
        },
      },
    });
    partialCtx.store.updateProfile('plus-1', { authStatus: 'authenticated' });

    try {
      const { token } = partialCtx.issueSessionToken();
      const hdrs = { Authorization: `Bearer ${token}` };

      const startRes = await partialCtx.app.inject({
        method: 'POST',
        url: '/api/missions',
        headers: hdrs,
        payload: {
          prompt: 'Build a clean task queue helper',
          workspacePath: tmpWs,
          runtimeMode: 'codex',
          webSearchEnabled: false,
        },
      });
      const created = startRes.json() as Mission;
      const waiting = await waitForStatus(partialCtx, created.id, 'waiting_approval');
      expect(waiting.stagedChanges.length).toBe(2);

      const failRes = await partialCtx.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/approval`,
        headers: hdrs,
        payload: {
          decision: 'approve',
          approvedChangeIds: waiting.stagedChanges.map((c) => c.id),
        },
      });
      expect(failRes.statusCode).toBe(400);
      expect(fs.existsSync(path.join(tmpWs, waiting.stagedChanges[0].relativePath))).toBe(true);
      expect(fs.existsSync(path.join(tmpWs, waiting.stagedChanges[1].relativePath))).toBe(false);

      // Durable batch state lets Undo roll back the first file even though the batch failed halfway
      const undoRes = await partialCtx.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/undo`,
        headers: hdrs,
        payload: {},
      });
      expect(undoRes.statusCode).toBe(200);
      expect(fs.existsSync(path.join(tmpWs, waiting.stagedChanges[0].relativePath))).toBe(false);
    } finally {
      await partialCtx.closeAll();
    }
  });

  it('pauses on usage limit, rejects resume while cooldown active, and resumes same profile without repeating completed/skipped stages', async () => {
    const executedLog: Array<{ stage: string; account: string }> = [];
    let failOnResearchOnce = true;

    const limitSimAdapter: AgentRuntimeAdapter = {
      mode: 'codex',
      async runStage(ctx) {
        executedLog.push({ stage: ctx.stageKey, account: ctx.profile.id });
        if (ctx.stageKey === 'research' && failOnResearchOnce) {
          failOnResearchOnce = false;
          return { outputText: '', rateLimited: true, cooldownMinutes: 15 };
        }
        if (ctx.stageKey === 'code_draft') {
          return {
            outputText: 'Drafted on resumed same profile',
            proposedEdits: [
              {
                relativePath: 'resumed-out.ts',
                action: 'create',
                proposedContent: 'export const resumedSameProfile = true;\n',
                rationale: 'Drafted after usage limit reset',
              },
            ],
          };
        }
        return { outputText: `Stage ${ctx.stageKey} output via ${ctx.profile.id}` };
      },
    };

    const ctx2 = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      adapterOverride: limitSimAdapter,
    });

    try {
      const { token } = ctx2.issueSessionToken();
      const hdrs = { Authorization: `Bearer ${token}` };

      ctx2.store.updateProfile('plus-1', { authStatus: 'authenticated' });
      ctx2.store.updateProfile('plus-2', { authStatus: 'authenticated' });

      const startRes = await ctx2.app.inject({
        method: 'POST',
        url: '/api/missions',
        headers: hdrs,
        payload: {
          prompt: 'Verify pause on limit and resume on same profile',
          workspacePath: tmpWs,
          runtimeMode: 'codex',
          webSearchEnabled: true,
        },
      });
      expect(startRes.statusCode).toBe(201);
      const created = startRes.json() as Mission;

      const paused = await waitForStatus(ctx2, created.id, 'paused_limit');
      expect(paused.currentStage).toBe('research');
      expect(paused.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('completed');
      expect(paused.limitNotice).toMatch(/usage limit/i);
      expect(paused.limitNotice).not.toMatch(/standby/i);
      expect(ctx2.store.getProfile('plus-1')?.authStatus).toBe('cooldown');

      // Cannot resume while cooldown window is still active
      const earlyResume = await ctx2.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/resume-after-limit`,
        headers: hdrs,
        payload: {},
      });
      expect(earlyResume.statusCode).toBe(400);

      // Once usage window resets on the SAME profile, resume cleanly from Stage 2
      ctx2.store.updateProfile('plus-1', {
        cooldownUntil: new Date(Date.now() - 1000).toISOString(),
      });
      const resumeRes = await ctx2.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/resume-after-limit`,
        headers: hdrs,
        payload: {},
      });
      expect(resumeRes.statusCode).toBe(200);

      const waiting = await waitForStatus(ctx2, created.id, 'waiting_approval');
      expect(waiting.activeAccountId).toBe('plus-1');
      expect(ctx2.store.getActiveProfile()?.id).toBe('plus-1');
      expect(waiting.stages.slice(0, 4).every((s) => s.status === 'completed')).toBe(true);

      // Stage 1 (reasoning) ran ONLY ONCE on plus-1 and was never repeated; plus-2 was never used
      expect(executedLog).toEqual([
        { stage: 'reasoning', account: 'plus-1' },
        { stage: 'research', account: 'plus-1' },
        { stage: 'research', account: 'plus-1' },
        { stage: 'planning', account: 'plus-1' },
        { stage: 'code_draft', account: 'plus-1' },
      ]);
    } finally {
      await ctx2.closeAll();
    }
  });

  it('rejects live codex mode cleanly when active account is not signed in and rejects removed mock mode', async () => {
    serverCtx.store.updateProfile('plus-1', { authStatus: 'unauthenticated' });
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Test live mode guard',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/not signed in/i);

    const mockRes = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Test removed demo mode guard',
        workspacePath: tmpWs,
        runtimeMode: 'mock',
        webSearchEnabled: false,
      },
    });
    expect(mockRes.statusCode).toBe(400);
    expect((mockRes.json() as { error: string }).error).toMatch(/demo mode/i);
  });

  it('routes quick_ask to a single Research stage and completes read-only with zero disk writes', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'How does authentication work in this project?',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        workflowMode: 'auto',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Mission;
    expect(created.resolvedMode).toBe('quick_ask');

    const completed = await waitForStatus(serverCtx, created.id, 'completed');
    expect(completed.stages.find((s) => s.stageKey === 'research')?.status).toBe('completed');
    expect(completed.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'planning')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'code_draft')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'approval')?.status).toBe('skipped');
    expect(completed.stagedChanges.length).toBe(0);
    expect(fs.existsSync(path.join(tmpWs, 'office-deliverables'))).toBe(false);
  });

  it('routes quick_edit through lightweight diff review before writing and supports Undo', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Fix typo in README.md',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        workflowMode: 'auto',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Mission;
    expect(created.resolvedMode).toBe('quick_edit');

    const waiting = await waitForStatus(serverCtx, created.id, 'waiting_approval');
    expect(waiting.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('skipped');
    expect(waiting.stages.find((s) => s.stageKey === 'research')?.status).toBe('skipped');
    expect(waiting.stages.find((s) => s.stageKey === 'planning')?.status).toBe('skipped');
    expect(waiting.stages.find((s) => s.stageKey === 'code_draft')?.status).toBe('completed');
    expect(waiting.stages.find((s) => s.stageKey === 'approval')?.status).toBe('waiting_approval');
    expect(waiting.stagedChanges.length).toBe(1);

    const targetFile = path.join(tmpWs, waiting.stagedChanges[0].relativePath);
    // Zero bytes written prior to explicit approval!
    expect(fs.existsSync(targetFile)).toBe(false);

    const approveRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
      headers: authHeaders,
      payload: {
        decision: 'approve',
        approvedChangeIds: [waiting.stagedChanges[0].id],
      },
    });
    expect(approveRes.statusCode).toBe(200);
    const completed = approveRes.json() as Mission;
    expect(completed.status).toBe('completed');
    expect(completed.hasUndoBackup).toBe(true);
    expect(fs.existsSync(targetFile)).toBe(true);

    const undoRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/undo`,
      headers: authHeaders,
      payload: {},
    });
    expect(undoRes.statusCode).toBe(200);
    expect(fs.existsSync(targetFile)).toBe(false);
  });

  it('routes research_spec to Research + Planning only without touching disk', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      headers: authHeaders,
      payload: {
        prompt: 'Research WebSocket backoff options and write an architecture spec',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        workflowMode: 'auto',
        webSearchEnabled: true,
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Mission;
    expect(created.resolvedMode).toBe('research_spec');

    const completed = await waitForStatus(serverCtx, created.id, 'completed');
    expect(completed.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'research')?.status).toBe('completed');
    expect(completed.stages.find((s) => s.stageKey === 'planning')?.status).toBe('completed');
    expect(completed.stages.find((s) => s.stageKey === 'code_draft')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'approval')?.status).toBe('skipped');
    expect(fs.existsSync(path.join(tmpWs, 'office-deliverables'))).toBe(false);
  });
});
