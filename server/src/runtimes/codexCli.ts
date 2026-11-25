import type { StagedChangeAction } from '@mao/shared';
import type { ProposedEditInput } from '../tools/workspace.js';
import { listWorkspaceTree } from '../tools/workspace.js';
import type {
  AgentRuntimeAdapter,
  LeadTurnExecutionContext,
  LeadTurnExecutionResult,
  StageExecutionContext,
  StageExecutionResult,
} from './adapter.js';
import {
  spawnCodexProcess,
  validateCodexHome,
  validateModelName,
  type CodexSpawnFn,
} from './codexLauncher.js';

function buildStagePrompt(ctx: StageExecutionContext): string {
  const treePreview = listWorkspaceTree(ctx.workspacePath, 45).join('\n') || '(empty directory)';
  const ctxBlock = ctx.projectContextBlock?.trim() ? ctx.projectContextBlock.trim() : '';

  if (ctx.stageKey === 'reasoning') {
    return [
      'You are the Stage 1 REASONER subagent in a Multi-Agent Orchestration Office.',
      'Do NOT modify any files. Analyze the mission goal, edge cases, risks, and sub-questions for the Researcher.',
      `Workspace files (read-only snapshot):\n${treePreview}`,
      ctxBlock,
      `User Mission:\n${ctx.prompt}`,
      'Return a clear, structured Markdown Reasoning Brief.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (ctx.stageKey === 'research') {
    if (ctx.resolvedMode === 'quick_ask') {
      return [
        'You are the RESEARCH & Q&A specialist in Ciel Studio (Quick Ask mode).',
        'Do NOT modify any files. Answer the user directly and concisely by inspecting relevant workspace files read-only' +
          (ctx.webSearchEnabled ? ' and using web search when external facts or up-to-date docs help.' : '.'),
        `Workspace files (read-only snapshot):\n${treePreview}`,
        ctxBlock,
        `User Question:\n${ctx.prompt}`,
        'Return a crisp, accurate Markdown answer directly addressing the user.',
      ]
        .filter(Boolean)
        .join('\n\n');
    }

    return [
      'You are the Stage 2 RESEARCHER subagent.',
      'Do NOT modify any files. Inspect relevant existing workspace files read-only' +
        (ctx.webSearchEnabled ? ' and use web search for up-to-date docs/best practices.' : '.'),
      ctx.priorOutputs.reasoning
        ? `Stage 1 Reasoning Brief:\n${ctx.priorOutputs.reasoning}`
        : `Workspace files (read-only snapshot):\n${treePreview}`,
      ctxBlock,
      `User Mission:\n${ctx.prompt}`,
      'Return verified Research Findings with concrete technical references.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (ctx.stageKey === 'planning') {
    if (ctx.resolvedMode === 'research_spec') {
      return [
        'You are the WRITING & SPEC PLANNER subagent (Research & Plan mode — read-only deliverable).',
        'Do NOT modify any files. Synthesize the research findings into a complete, standalone Markdown report, comparison, or technical specification.',
        ctxBlock,
        `Research Findings:\n${ctx.priorOutputs.research ?? '(none)'}`,
        `User Mission:\n${ctx.prompt}`,
        'Return a well-structured Markdown report or plan ready for the user to read directly.',
      ]
        .filter(Boolean)
        .join('\n\n');
    }

    return [
      'You are the Stage 3 WRITING & PLANNING subagent.',
      'Do NOT modify any files. Synthesize Stage 1 + Stage 2 into an explicit file-by-file Implementation Plan.',
      ctxBlock,
      `Stage 1 Reasoning:\n${ctx.priorOutputs.reasoning ?? ''}`,
      `Stage 2 Research:\n${ctx.priorOutputs.research ?? ''}`,
      `User Mission:\n${ctx.prompt}`,
      'Return a crisp, actionable implementation plan listing exact relative paths to create or modify.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  // Stage 4 / Quick Edit: Code Drafting (read-only sandbox -> structured JSON diff proposal for Human Approval Gate)
  const isQuickEdit = ctx.resolvedMode === 'quick_edit';
  return [
    isQuickEdit
      ? 'You are the QUICK EDIT Engineer in Ciel Studio.'
      : 'You are the Stage 4 CODE DRAFTER subagent.',
    'Do NOT modify files directly on disk. Output a brief explanation followed by a fenced ```json block with this exact schema:',
    '{"edits":[{"relativePath":"path/to/file.ts","action":"create"|"modify"|"delete","rationale":"why","proposedContent":"full file content or null for delete"}]}',
    ctxBlock,
    isQuickEdit
      ? `Workspace files (read-only snapshot):\n${treePreview}`
      : `Stage 3 Plan:\n${ctx.priorOutputs.planning ?? ''}`,
    ctx.revisionFeedback ? `Human Reviewer Revision Feedback:\n${ctx.revisionFeedback}` : '',
    `User Mission:\n${ctx.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildLeadTurnPrompt(ctx: LeadTurnExecutionContext): string {
  const treePreview = listWorkspaceTree(ctx.workspacePath, 45).join('\n') || '(empty directory)';
  return [
    'You are Ciel, the continuous Lead Agent Overseer in Ciel Studio.',
    'Maintain seamless project continuity using the Portable Project Context Pack below (even when the user switches subscription accounts).',
    'Inspect workspace files strictly read-only. Never modify files directly; if file changes are needed, summarize what should change and invite the user to dispatch an edit or full workflow for Diff Review.',
    `Workspace files (read-only snapshot):\n${treePreview}`,
    ctx.projectContextBlock.trim(),
    `Latest User Message:\n${ctx.prompt}`,
    'Respond clearly and concisely in Markdown.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function extractProposedEdits(rawText: string): ProposedEditInput[] {
  const jsonBlocks = Array.from(rawText.matchAll(/```json\s*([\s\S]*?)```/gi));
  for (let i = jsonBlocks.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(jsonBlocks[i][1]) as { edits?: unknown[] };
      if (Array.isArray(parsed.edits)) {
        return parsed.edits.map((raw): ProposedEditInput => {
          if (!raw || typeof raw !== 'object') {
            return {
              relativePath: '',
              action: 'invalid' as unknown as StagedChangeAction,
              proposedContent: null,
              rationale: '',
            };
          }
          const item = raw as Record<string, unknown>;
          return {
            relativePath: typeof item.relativePath === 'string' ? item.relativePath : '',
            action:
              item.action === undefined ? undefined : (String(item.action) as StagedChangeAction),
            proposedContent:
              item.proposedContent === null || item.proposedContent === undefined
                ? null
                : String(item.proposedContent),
            rationale: String(item.rationale ?? 'Drafted by Codex Code Drafter subagent'),
          };
        });
      }
    } catch {
      // Try earlier block
    }
  }
  return [];
}

export function parseCodexJsonlLine(line: string): { textDelta?: string; toolLabel?: string; rateLimited?: boolean } {
  const trimmed = line.trim();
  if (!trimmed) return {};
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const type = String(obj.type ?? '');

    if (/rate_limit|usage_limit|too_many_requests/i.test(trimmed)) {
      return { rateLimited: true };
    }
    if (type === 'item.completed' || type === 'message.completed') {
      const item = obj.item as Record<string, unknown> | undefined;
      const text = item?.text ?? obj.text ?? '';
      if (typeof text === 'string' && text) return { textDelta: `${text}\n` };
    }
    if (type.includes('delta') && typeof obj.delta === 'string') {
      return { textDelta: obj.delta };
    }
    if (type.includes('tool') || type.includes('command')) {
      const name = String((obj.item as Record<string, unknown> | undefined)?.name ?? obj.tool ?? type);
      return { toolLabel: name };
    }
    return {};
  } catch {
    return { textDelta: `${trimmed}\n` };
  }
}

export interface CodexAdapterOptions {
  codexExecutable?: string;
  spawnFn?: CodexSpawnFn;
}

export class CodexCliAdapter implements AgentRuntimeAdapter {
  readonly mode = 'codex' as const;
  private readonly spawnFn: CodexSpawnFn;
  private readonly codexExecutable?: string;

  constructor(options: CodexAdapterOptions = {}) {
    this.codexExecutable = options.codexExecutable;
    this.spawnFn = options.spawnFn ?? spawnCodexProcess;
  }

  private async executeCodexPrompt(params: {
    prompt: string;
    workspacePath: string;
    profile: StageExecutionContext['profile'];
    allowSearch: boolean;
    signal: AbortSignal;
    onChunk: (chunk: string) => void;
    onToolActivity: (toolLabel: string) => void;
  }): Promise<{ outputText: string; rateLimited?: boolean; cooldownMinutes?: number }> {
    if (params.signal.aborted) {
      throw new Error('Execution cancelled by user.');
    }

    const codexHome = validateCodexHome(params.profile.codexHomeDir);
    const args: string[] = ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check'];

    if (params.profile.model?.trim()) {
      args.push('--model', validateModelName(params.profile.model));
    }
    if (params.allowSearch) {
      args.push('--search');
    }
    // Pass prompt via stdin ('-') rather than CLI args to avoid command-line quoting/length risks
    args.push('-');

    return new Promise((resolve, reject) => {
      let child;
      try {
        child = this.spawnFn(args, {
          cwd: params.workspacePath,
          env: { ...process.env, CODEX_HOME: codexHome },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          codexExecutable: this.codexExecutable,
        });
      } catch (err) {
        reject(new Error(`Could not launch Codex CLI: ${err instanceof Error ? err.message : String(err)}`));
        return;
      }

      let fullOutput = '';
      let stderrBuf = '';
      let lineBuf = '';
      let rateLimited = false;
      let settled = false;

      const cleanup = () => {
        params.signal.removeEventListener('abort', onAbort);
      };

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const finishResolve = (res: { outputText: string; rateLimited?: boolean; cooldownMinutes?: number }) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
      };

      const onAbort = () => {
        try {
          child.stdin?.destroy();
        } catch {
          // Ignore stream cleanup errors
        }
        try {
          child.kill();
        } catch {
          // Ignore kill errors
        }
        finishReject(new Error('Execution cancelled by user.'));
      };
      params.signal.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (chunk: Buffer) => {
        lineBuf += chunk.toString('utf8');
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? '';
        for (const line of lines) {
          const parsed = parseCodexJsonlLine(line);
          if (parsed.rateLimited) rateLimited = true;
          if (parsed.toolLabel) params.onToolActivity(parsed.toolLabel);
          if (parsed.textDelta) {
            fullOutput += parsed.textDelta;
            params.onChunk(parsed.textDelta);
          }
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderrBuf += text;
        if (/rate.?limit|usage.?limit|429|cooldown/i.test(text)) {
          rateLimited = true;
        }
      });

      child.on('error', (err) => {
        finishReject(new Error(`Could not launch Codex CLI: ${err.message}`));
      });

      child.on('exit', (code) => {
        if (lineBuf.trim()) {
          const parsed = parseCodexJsonlLine(lineBuf);
          if (parsed.rateLimited) rateLimited = true;
          if (parsed.textDelta) {
            fullOutput += parsed.textDelta;
            params.onChunk(parsed.textDelta);
          }
        }

        if (rateLimited) {
          finishResolve({
            outputText: fullOutput || stderrBuf || 'ChatGPT Plus usage window reached. Profile paused.',
            rateLimited: true,
            cooldownMinutes: 15,
          });
          return;
        }

        if (code !== 0) {
          finishReject(
            new Error(
              stderrBuf.trim().slice(-320) ||
                `Codex CLI exited with code ${code}. Verify login status for ${params.profile.label}.`,
            ),
          );
          return;
        }

        finishResolve({ outputText: fullOutput.trim() });
      });

      if (child.stdin) {
        child.stdin.on('error', () => {
          // Process exited before consuming full stdin; exit/error handlers report outcome.
        });
        child.stdin.end(params.prompt, 'utf8');
      }
    });
  }

  async runStage(ctx: StageExecutionContext): Promise<StageExecutionResult> {
    const prompt = buildStagePrompt(ctx);
    const res = await this.executeCodexPrompt({
      prompt,
      workspacePath: ctx.workspacePath,
      profile: ctx.profile,
      allowSearch: ctx.stageKey === 'research' && ctx.webSearchEnabled,
      signal: ctx.signal,
      onChunk: ctx.onChunk,
      onToolActivity: ctx.onToolActivity,
    });
    if (res.rateLimited) {
      return res;
    }
    const proposedEdits = ctx.stageKey === 'code_draft' ? extractProposedEdits(res.outputText) : undefined;
    return { outputText: res.outputText, proposedEdits };
  }

  async runLeadTurn(ctx: LeadTurnExecutionContext): Promise<LeadTurnExecutionResult> {
    const prompt = buildLeadTurnPrompt(ctx);
    return this.executeCodexPrompt({
      prompt,
      workspacePath: ctx.workspacePath,
      profile: ctx.profile,
      allowSearch: ctx.webSearchEnabled,
      signal: ctx.signal,
      onChunk: ctx.onChunk,
      onToolActivity: ctx.onToolActivity,
    });
  }
}
