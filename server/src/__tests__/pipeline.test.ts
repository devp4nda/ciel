import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Mission } from '@mao/shared';
import { createOfficeServer, type OfficeAppContext } from '../app.js';
import type { AgentRuntimeAdapter } from '../runtimes/adapter.js';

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

describe('5-stage pipeline orchestration, single-active account switching, approval gate, and undo', () => {
  let tmpData: string;
  let tmpWs: string;
  let serverCtx: OfficeAppContext;

  beforeEach(async () => {
    tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-data-'));
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-target-'));
    fs.writeFileSync(path.join(tmpWs, 'README.md'), '# Sample Target\n', 'utf8');

    serverCtx = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      mockStepDelayMs: 5,
      commandRunner: async () => ({ ok: false, stdout: '', stderr: 'not installed' }),
    });
  });

  afterEach(async () => {
    await serverCtx.closeAll();
    fs.rmSync(tmpData, { recursive: true, force: true });
    fs.rmSync(tmpWs, { recursive: true, force: true });
  });

  it('runs Stages 1-4 via single active account, pauses at Stage 5, supports Revise -> Approve -> Undo', async () => {
    const startRes = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        prompt: 'Build a clean task queue helper',
        workspacePath: tmpWs,
        runtimeMode: 'mock',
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

    // Revise -> Stage 4 -> Stage 5
    const reviseRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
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

    // Approve & apply writes
    const approveRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/approval`,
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

    // Mission Archive & Trophy Shelf counter reflect completed mission
    const archiveRes = await serverCtx.app.inject({
      method: 'GET',
      url: '/api/missions',
    });
    expect(archiveRes.statusCode).toBe(200);
    const archive = archiveRes.json() as { missions: Mission[]; completedCount: number };
    expect(archive.completedCount).toBe(1);
    expect(archive.missions.some((m) => m.id === created.id && m.status === 'completed')).toBe(true);

    // Undo restores exact prior state
    const undoRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/undo`,
      payload: {},
    });
    expect(undoRes.statusCode).toBe(200);
    for (const chg of revisedWaiting.stagedChanges) {
      expect(fs.existsSync(path.join(tmpWs, chg.relativePath))).toBe(false);
    }
  });

  it('pauses gracefully on account usage limit, switches to standby account, and resumes exact stage without re-running Stage 1', async () => {
    const executedLog: Array<{ stage: string; account: string }> = [];

    const limitSimAdapter: AgentRuntimeAdapter = {
      mode: 'codex',
      async runStage(ctx) {
        executedLog.push({ stage: ctx.stageKey, account: ctx.profile.id });
        // Simulate ChatGPT Plus #1 hitting its usage window on Stage 2 (research)
        if (ctx.profile.id === 'plus-1' && ctx.stageKey === 'research') {
          return { outputText: '', rateLimited: true, cooldownMinutes: 15 };
        }
        if (ctx.stageKey === 'code_draft') {
          return {
            outputText: 'Drafted by standby account',
            proposedEdits: [
              {
                relativePath: 'standby-out.ts',
                action: 'create',
                proposedContent: 'export const switched = true;\n',
                rationale: 'Drafted after account switchover',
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
      adaptersOverride: { codex: limitSimAdapter },
    });

    try {
      // Mark Plus #1 (Active) and Plus #2 (Standby) as authenticated
      ctx2.store.updateProfile('plus-1', { authStatus: 'authenticated' });
      ctx2.store.updateProfile('plus-2', { authStatus: 'authenticated' });

      const startRes = await ctx2.app.inject({
        method: 'POST',
        url: '/api/missions',
        payload: {
          prompt: 'Verify pause on limit and standby switch',
          workspacePath: tmpWs,
          runtimeMode: 'codex',
          webSearchEnabled: true,
        },
      });
      expect(startRes.statusCode).toBe(201);
      const created = startRes.json() as Mission;

      // Mission pauses cleanly as paused_limit during Stage 2
      const paused = await waitForStatus(ctx2, created.id, 'paused_limit');
      expect(paused.currentStage).toBe('research');
      expect(paused.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('completed');
      expect(paused.limitNotice).toMatch(/usage limit/i);
      expect(ctx2.store.getProfile('plus-1')?.authStatus).toBe('cooldown');

      // Switch to Standby Account #2 and resume directly from Stage 2
      const resumeRes = await ctx2.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/resume-with-account`,
        payload: { profileId: 'plus-2' },
      });
      expect(resumeRes.statusCode).toBe(200);

      const waiting = await waitForStatus(ctx2, created.id, 'waiting_approval');
      expect(waiting.activeAccountId).toBe('plus-2');
      expect(ctx2.store.getActiveProfile()?.id).toBe('plus-2');
      expect(waiting.stages.slice(0, 4).every((s) => s.status === 'completed')).toBe(true);

      // Verify Stage 1 (reasoning) ran ONLY ONCE on plus-1 and was NEVER repeated after switching!
      expect(executedLog).toEqual([
        { stage: 'reasoning', account: 'plus-1' },
        { stage: 'research', account: 'plus-1' },
        { stage: 'research', account: 'plus-2' },
        { stage: 'planning', account: 'plus-2' },
        { stage: 'code_draft', account: 'plus-2' },
      ]);
    } finally {
      await ctx2.closeAll();
    }
  });

  it('rejects live codex mode cleanly when active account is not signed in', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        prompt: 'Test live mode guard',
        workspacePath: tmpWs,
        runtimeMode: 'codex',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/not signed in/i);
  });

  it('routes quick_ask to a single Research stage and completes read-only with zero disk writes', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        prompt: 'How does authentication work in this project?',
        workspacePath: tmpWs,
        runtimeMode: 'mock',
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

  it('routes quick_edit straight to Engineering, auto-applies without Approval Gate, and supports Undo', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        prompt: 'Fix typo in README.md',
        workspacePath: tmpWs,
        runtimeMode: 'mock',
        workflowMode: 'auto',
        webSearchEnabled: false,
      },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Mission;
    expect(created.resolvedMode).toBe('quick_edit');

    const completed = await waitForStatus(serverCtx, created.id, 'completed');
    expect(completed.stages.find((s) => s.stageKey === 'reasoning')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'research')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'planning')?.status).toBe('skipped');
    expect(completed.stages.find((s) => s.stageKey === 'code_draft')?.status).toBe('completed');
    expect(completed.stages.find((s) => s.stageKey === 'approval')?.status).toBe('skipped');
    expect(completed.hasUndoBackup).toBe(true);
    expect(completed.stagedChanges.length).toBe(1);
    expect(completed.stagedChanges[0].status).toBe('applied');

    const targetFile = path.join(tmpWs, completed.stagedChanges[0].relativePath);
    expect(fs.existsSync(targetFile)).toBe(true);

    const undoRes = await serverCtx.app.inject({
      method: 'POST',
      url: `/api/missions/${created.id}/undo`,
      payload: {},
    });
    expect(undoRes.statusCode).toBe(200);
    expect(fs.existsSync(targetFile)).toBe(false);
  });

  it('routes research_spec to Research + Planning only without touching disk', async () => {
    const res = await serverCtx.app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        prompt: 'Research WebSocket backoff options and write an architecture spec',
        workspacePath: tmpWs,
        runtimeMode: 'mock',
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

  it('never executes skipped stages when resuming a rate-limited quick_edit mission on a standby account', async () => {
    const executed: Array<{ stage: string; account: string }> = [];
    const quickLimitAdapter: AgentRuntimeAdapter = {
      mode: 'codex',
      async runStage(ctx) {
        executed.push({ stage: ctx.stageKey, account: ctx.profile.id });
        if (ctx.profile.id === 'plus-1') {
          return { outputText: '', rateLimited: true, cooldownMinutes: 10 };
        }
        return {
          outputText: 'Quick edit applied by standby account',
          proposedEdits: [
            {
              relativePath: 'quick-standby.ts',
              action: 'create',
              proposedContent: 'export const quickStandby = true;\n',
              rationale: 'Direct edit after switchover',
            },
          ],
        };
      },
    };

    const ctx3 = await createOfficeServer({
      dbPath: ':memory:',
      dataDir: tmpData,
      defaultWorkspacePath: tmpWs,
      adaptersOverride: { codex: quickLimitAdapter },
    });

    try {
      ctx3.store.updateProfile('plus-1', { authStatus: 'authenticated' });
      ctx3.store.updateProfile('plus-2', { authStatus: 'authenticated' });

      const startRes = await ctx3.app.inject({
        method: 'POST',
        url: '/api/missions',
        payload: {
          prompt: 'Fix typo in README.md',
          workspacePath: tmpWs,
          runtimeMode: 'codex',
          workflowMode: 'auto',
          webSearchEnabled: false,
        },
      });
      expect(startRes.statusCode).toBe(201);
      const created = startRes.json() as Mission;
      expect(created.resolvedMode).toBe('quick_edit');

      const paused = await waitForStatus(ctx3, created.id, 'paused_limit');
      expect(paused.currentStage).toBe('code_draft');

      const resumeRes = await ctx3.app.inject({
        method: 'POST',
        url: `/api/missions/${created.id}/resume-with-account`,
        payload: { profileId: 'plus-2' },
      });
      expect(resumeRes.statusCode).toBe(200);

      const completed = await waitForStatus(ctx3, created.id, 'completed');
      expect(completed.hasUndoBackup).toBe(true);
      expect(fs.existsSync(path.join(tmpWs, 'quick-standby.ts'))).toBe(true);
      expect(executed).toEqual([
        { stage: 'code_draft', account: 'plus-1' },
        { stage: 'code_draft', account: 'plus-2' },
      ]);
    } finally {
      await ctx3.closeAll();
    }
  });
});
