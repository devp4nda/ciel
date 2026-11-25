import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OfficeStore } from '../db/store.js';
import { OfficeEventBus } from '../events/bus.js';
import { CodexProfileManager, type CommandRunner } from '../profiles/manager.js';
import { CodexCliAdapter, extractProposedEdits, parseCodexJsonlLine } from '../runtimes/codexCli.js';
import {
  resolveNpmCmdShimTarget,
  resolveTrustedCodexCommand,
  validateCodexHome,
  validateModelName,
} from '../runtimes/codexLauncher.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODEX_TEST_DOUBLE = path.resolve(__dirname, '../../../desktop/scripts/codex-test-double.mjs');

describe('secure Windows Codex launch, isolated CODEX_HOME profiles, and parsing', () => {
  let tmpDir: string;
  let tmpWs: string;
  let store: OfficeStore;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-prof-'));
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-ws-'));
    fs.writeFileSync(path.join(tmpWs, 'README.md'), '# Test Workspace\n', 'utf8');
    store = new OfficeStore({ dbPath: ':memory:', dataDir: tmpDir });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpWs, { recursive: true, force: true });
  });

  it('injects isolated CODEX_HOME per profile when verifying login status and validates model names', async () => {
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

    const bus = new OfficeEventBus(store, tmpWs);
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

    // Reject false-positive exit-0 output that lacks positive Codex sign-in confirmation
    const noisyMgr = new CodexProfileManager(store, bus, async () => ({
      ok: true,
      stdout: '',
      stderr: '[8244:1125/172546.124:ERROR:net\\disk_cache\\cache_util_win.cc:25] Unable to move cache',
    }));
    const checkedNoisy = await noisyMgr.refreshAuthStatus('plus-1');
    expect(checkedNoisy.authStatus).toBe('unauthenticated');
    expect(checkedNoisy.accountHint).toBeNull();

    // Switching active profile keeps strictly one active at a time
    mgr.setActive('plus-2');
    expect(store.getProfile('plus-1')!.isActive).toBe(false);
    expect(store.getProfile('plus-2')!.isActive).toBe(true);

    // Model & CODEX_HOME validation fail closed on shell/flag injection
    expect(() => validateModelName('--dangerously-bypass')).toThrow(/Invalid Codex model/i);
    expect(() => validateModelName('gpt-5.4 & calc.exe')).toThrow(/Invalid Codex model/i);
    expect(() => mgr.update('plus-1', { model: 'bad model; whoami' })).toThrow(/Invalid Codex model/i);
    expect(() => validateCodexHome(path.join(tmpDir, 'outside'), path.join(tmpDir, 'profiles'))).toThrow(
      /must reside inside/i,
    );
  });

  it('resolves npm .cmd shims to underlying JS entrypoint without shell execution', () => {
    const fakeNpmBin = path.join(tmpDir, 'npm-bin');
    const pkgDir = path.join(fakeNpmBin, 'node_modules', '@openai', 'codex', 'bin');
    fs.mkdirSync(pkgDir, { recursive: true });
    const realJs = path.join(pkgDir, 'codex.js');
    fs.writeFileSync(realJs, 'console.log("ok");\n', 'utf8');
    const cmdShim = path.join(fakeNpmBin, 'codex.cmd');
    fs.writeFileSync(
      cmdShim,
      `@ECHO off\r\n"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`,
      'utf8',
    );

    const resolvedShim = resolveNpmCmdShimTarget(cmdShim);
    expect(resolvedShim).toBe(fs.realpathSync(realJs));

    // Reject explicit .cmd path passed directly as CIEL_CODEX_PATH
    expect(() => resolveTrustedCodexCommand({ explicitPath: cmdShim })).toThrow(/Refusing to execute shell wrapper/i);

    // Explicit JS test double resolves via node execPath cleanly with ELECTRON_RUN_AS_NODE=1
    const resolvedDouble = resolveTrustedCodexCommand({ explicitPath: CODEX_TEST_DOUBLE });
    expect(resolvedDouble.command).toBe(process.execPath);
    expect(resolvedDouble.prefixArgs).toEqual([fs.realpathSync(CODEX_TEST_DOUBLE)]);
    expect(resolvedDouble.extraEnv).toEqual({ ELECTRON_RUN_AS_NODE: '1' });

    // PATH-resolved npm .cmd shim also injects ELECTRON_RUN_AS_NODE=1 for packaged Electron
    const resolvedViaPath = resolveTrustedCodexCommand({ env: { PATH: fakeNpmBin } });
    expect(resolvedViaPath.command).toBe(process.execPath);
    expect(resolvedViaPath.prefixArgs).toEqual([fs.realpathSync(realJs)]);
    expect(resolvedViaPath.extraEnv).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });

  it('launches Codex test double without shell, sends prompts via stdin, streams output, handles errors & cancellation', async () => {
    const profile = store.getProfile('plus-1')!;
    const capturePath = path.join(tmpDir, 'capture.jsonl');
    const prevCapture = process.env.CIEL_TEST_CODEX_CAPTURE_FILE;
    const prevBehavior = process.env.CIEL_TEST_CODEX_BEHAVIOR;
    process.env.CIEL_TEST_CODEX_CAPTURE_FILE = capturePath;

    const adapter = new CodexCliAdapter({ codexExecutable: CODEX_TEST_DOUBLE });
    const dangerousPrompt = 'Explain auth & | %TEMP% ^ "quotes" \'and\' `ticks` $(calc) > pwn.txt\nLine 2';
    const dangerousRevision = 'Fix $(whoami) && echo PWNED';

    try {
      // 1. Streaming success with shell metacharacters delivered purely via stdin
      process.env.CIEL_TEST_CODEX_BEHAVIOR = 'success';
      const chunks: string[] = [];
      const tools: string[] = [];
      const res = await adapter.runStage({
        missionId: 'mis-sec',
        prompt: dangerousPrompt,
        workspacePath: tmpWs,
        stageKey: 'code_draft',
        resolvedMode: 'quick_edit',
        profile,
        webSearchEnabled: false,
        priorOutputs: {},
        revisionFeedback: dangerousRevision,
        signal: new AbortController().signal,
        onChunk: (c) => chunks.push(c),
        onToolActivity: (t) => tools.push(t),
      });

      expect(tools).toEqual(['read_workspace']);
      expect(chunks.join('')).toContain('Drafting');
      expect(res.proposedEdits).toHaveLength(1);
      expect(fs.existsSync(path.join(tmpWs, 'pwn.txt'))).toBe(false);

      const captured = JSON.parse(fs.readFileSync(capturePath, 'utf8').trim()) as {
        argv: string[];
        codexHome: string;
        readsStdin: boolean;
        promptText: string;
      };
      expect(captured.readsStdin).toBe(true);
      expect(captured.codexHome).toBe(profile.codexHomeDir);
      expect(captured.argv).toEqual([
        'exec',
        '--json',
        '--sandbox',
        'read-only',
        '--skip-git-repo-check',
        '--model',
        profile.model,
        '-',
      ]);
      // Shell metacharacters arrived verbatim in stdin, NEVER on argv!
      expect(captured.argv.join(' ')).not.toContain('PWNED');
      expect(captured.argv.join(' ')).not.toContain('%TEMP%');
      expect(captured.promptText).toContain(dangerousPrompt);
      expect(captured.promptText).toContain(dangerousRevision);

      // 2. Process failure propagation
      process.env.CIEL_TEST_CODEX_BEHAVIOR = 'exit_error';
      await expect(
        adapter.runStage({
          missionId: 'mis-err',
          prompt: 'Trigger error',
          workspacePath: tmpWs,
          stageKey: 'research',
          resolvedMode: 'quick_ask',
          profile,
          webSearchEnabled: false,
          priorOutputs: {},
          signal: new AbortController().signal,
          onChunk: () => {},
          onToolActivity: () => {},
        }),
      ).rejects.toThrow(/Simulated Codex CLI execution error/i);

      // 3. Cancellation via AbortSignal terminates spawned child cleanly
      process.env.CIEL_TEST_CODEX_BEHAVIOR = 'hang';
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 120);
      await expect(
        adapter.runStage({
          missionId: 'mis-abort',
          prompt: 'Hang and cancel',
          workspacePath: tmpWs,
          stageKey: 'research',
          resolvedMode: 'quick_ask',
          profile,
          webSearchEnabled: false,
          priorOutputs: {},
          signal: ac.signal,
          onChunk: () => {},
          onToolActivity: () => {},
        }),
      ).rejects.toThrow(/cancelled/i);
    } finally {
      if (prevCapture === undefined) delete process.env.CIEL_TEST_CODEX_CAPTURE_FILE;
      else process.env.CIEL_TEST_CODEX_CAPTURE_FILE = prevCapture;
      if (prevBehavior === undefined) delete process.env.CIEL_TEST_CODEX_BEHAVIOR;
      else process.env.CIEL_TEST_CODEX_BEHAVIOR = prevBehavior;
    }
  });

  it('parses Codex JSONL stream events and preserves Stage 4 edit blocks without dropping invalid actions', () => {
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
