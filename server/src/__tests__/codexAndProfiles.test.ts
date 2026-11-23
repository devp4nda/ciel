import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfficeStore } from '../db/store.js';
import { OfficeEventBus } from '../events/bus.js';
import { CodexProfileManager, type CommandRunner } from '../profiles/manager.js';
import { extractProposedEdits, parseCodexJsonlLine } from '../runtimes/codexCli.js';

describe('isolated CODEX_HOME profiles and Codex CLI parsing', () => {
  let tmpDir: string;
  let store: OfficeStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-prof-'));
    store = new OfficeStore({ dbPath: ':memory:', dataDir: tmpDir });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('injects isolated CODEX_HOME per profile when verifying login status', async () => {
    const seenHomes: string[] = [];
    const fakeRunner: CommandRunner = async (cmd, args, env) => {
      if (cmd === 'codex' && args[0] === 'login' && args[1] === 'status') {
        const home = env?.CODEX_HOME ?? '';
        seenHomes.push(home);
        if (home.endsWith('plus-1')) {
          return { ok: true, stdout: 'Logged in via ChatGPT Plus (account-1)', stderr: '' };
        }
        return { ok: false, stdout: 'Not logged in', stderr: '' };
      }
      return { ok: true, stdout: '1.0.0', stderr: '' };
    };

    const bus = new OfficeEventBus(store);
    const mgr = new CodexProfileManager(store, bus, fakeRunner);

    await mgr.refreshAllStatuses();
    expect(seenHomes).toHaveLength(3);
    expect(new Set(seenHomes).size).toBe(3);

    const p1 = store.getProfile('plus-1')!;
    const p2 = store.getProfile('plus-2')!;
    expect(p1.authStatus).toBe('authenticated');
    expect(p1.accountHint).toContain('account-1');
    expect(p1.isActive).toBe(true);
    expect(p2.authStatus).toBe('unauthenticated');
    expect(p2.isActive).toBe(false);

    // Switching active account keeps strictly one active at a time
    mgr.setActive('plus-2');
    expect(store.getProfile('plus-1')!.isActive).toBe(false);
    expect(store.getProfile('plus-2')!.isActive).toBe(true);
  });

  it('parses Codex JSONL stream events and Stage 4 JSON edit blocks cleanly', () => {
    expect(parseCodexJsonlLine(JSON.stringify({ type: 'response.output_text.delta', delta: 'hello' }))).toEqual({
      textDelta: 'hello',
    });
    expect(parseCodexJsonlLine(JSON.stringify({ type: 'error', message: 'rate_limit_exceeded' }))).toEqual({
      rateLimited: true,
    });

    const sampleMarkdown = [
      'Here are the drafted edits:',
      '```json',
      JSON.stringify({
        edits: [
          {
            relativePath: 'src/demo.ts',
            action: 'create',
            rationale: 'Demo file',
            proposedContent: 'export const x = 1;\n',
          },
        ],
      }),
      '```',
    ].join('\n');

    const edits = extractProposedEdits(sampleMarkdown);
    expect(edits).toHaveLength(1);
    expect(edits[0].relativePath).toBe('src/demo.ts');
    expect(edits[0].proposedContent).toBe('export const x = 1;\n');
  });
});
