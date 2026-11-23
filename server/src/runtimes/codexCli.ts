import { spawn } from 'node:child_process';
import type { StagedChangeAction } from '@mao/shared';
import type { ProposedEditInput } from '../tools/workspace.js';
import { listWorkspaceTree } from '../tools/workspace.js';
import type { AgentRuntimeAdapter, StageExecutionContext, StageExecutionResult } from './adapter.js';

function buildStagePrompt(ctx: StageExecutionContext): string {
  const treePreview = listWorkspaceTree(ctx.workspacePath, 45).join('\n') || '(empty directory)';

  if (ctx.stageKey === 'reasoning') {
    return [
      'You are the Stage 1 REASONER subagent in a Multi-Agent Orchestration Office.',
      'Do NOT modify any files. Analyze the mission goal, edge cases, risks, and sub-questions for the Researcher.',
      `Workspace files (read-only snapshot):\n${treePreview}`,
      `User Mission:\n${ctx.prompt}`,
      'Return a clear, structured Markdown Reasoning Brief.',
    ].join('\n\n');
  }

  if (ctx.stageKey === 'research') {
    if (ctx.resolvedMode === 'quick_ask') {
      return [
        'You are the RESEARCH & Q&A specialist in Ciel Studio (Quick Ask mode).',
        'Do NOT modify any files. Answer the user directly and concisely by inspecting relevant workspace files read-only' +
          (ctx.webSearchEnabled ? ' and using web search when external facts or up-to-date docs help.' : '.'),
        `Workspace files (read-only snapshot):\n${treePreview}`,
        `User Question:\n${ctx.prompt}`,
        'Return a crisp, accurate Markdown answer directly addressing the user.',
      ].join('\n\n');
    }

    return [
      'You are the Stage 2 RESEARCHER subagent.',
      'Do NOT modify any files. Inspect relevant existing workspace files read-only' +
        (ctx.webSearchEnabled ? ' and use web search for up-to-date docs/best practices.' : '.'),
      ctx.priorOutputs.reasoning ? `Stage 1 Reasoning Brief:\n${ctx.priorOutputs.reasoning}` : `Workspace files (read-only snapshot):\n${treePreview}`,
      `User Mission:\n${ctx.prompt}`,
      'Return verified Research Findings with concrete technical references.',
    ].join('\n\n');
  }

  if (ctx.stageKey === 'planning') {
    if (ctx.resolvedMode === 'research_spec') {
      return [
        'You are the WRITING & SPEC PLANNER subagent (Research & Plan mode — read-only deliverable).',
        'Do NOT modify any files. Synthesize the research findings into a complete, standalone Markdown report, comparison, or technical specification.',
        `Research Findings:\n${ctx.priorOutputs.research ?? '(none)'}`,
        `User Mission:\n${ctx.prompt}`,
        'Return a well-structured Markdown report or plan ready for the user to read directly.',
      ].join('\n\n');
    }

    return [
      'You are the Stage 3 WRITING & PLANNING subagent.',
      'Do NOT modify any files. Synthesize Stage 1 + Stage 2 into an explicit file-by-file Implementation Plan.',
      `Stage 1 Reasoning:\n${ctx.priorOutputs.reasoning ?? ''}`,
      `Stage 2 Research:\n${ctx.priorOutputs.research ?? ''}`,
      `User Mission:\n${ctx.prompt}`,
      'Return a crisp, actionable implementation plan listing exact relative paths to create or modify.',
    ].join('\n\n');
  }

  // Stage 4 / Quick Edit: Code Drafting
  const isQuickEdit = ctx.resolvedMode === 'quick_edit';
  return [
    isQuickEdit
      ? 'You are the QUICK EDIT Engineer in Ciel Studio.'
      : 'You are the Stage 4 CODE DRAFTER subagent.',
    'Do NOT modify files directly using shell commands. Output a brief explanation followed by a fenced ```json block with this exact schema:',
    '{"edits":[{"relativePath":"path/to/file.ts","action":"create"|"modify","rationale":"why","proposedContent":"full file content"}]}',
    isQuickEdit
      ? `Workspace files (read-only snapshot):\n${treePreview}`
      : `Stage 3 Plan:\n${ctx.priorOutputs.planning ?? ''}`,
    ctx.revisionFeedback ? `Human Reviewer Revision Feedback:\n${ctx.revisionFeedback}` : '',
    `User Mission:\n${ctx.prompt}`,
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
        return parsed.edits
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item): ProposedEditInput => {
            const action: StagedChangeAction | undefined =
              item.action === 'delete' || item.action === 'modify' || item.action === 'create'
                ? item.action
                : undefined;
            return {
              relativePath: String(item.relativePath ?? ''),
              action,
              proposedContent: item.proposedContent == null ? null : String(item.proposedContent),
              rationale: String(item.rationale ?? 'Drafted by Codex Code Drafter subagent'),
            };
          })
          .filter((e) => e.relativePath.length > 0);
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

export class CodexCliAdapter implements AgentRuntimeAdapter {
  readonly mode = 'codex' as const;

  async runStage(ctx: StageExecutionContext): Promise<StageExecutionResult> {
    const prompt = buildStagePrompt(ctx);
    const args = ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check'];
    if (ctx.profile.model) {
      args.push('--model', ctx.profile.model);
    }
    if (ctx.stageKey === 'research' && ctx.webSearchEnabled) {
      args.push('--search');
    }
    args.push(prompt);

    const isWin = process.platform === 'win32';

    return new Promise<StageExecutionResult>((resolve, reject) => {
      const child = spawn(isWin ? 'codex.cmd' : 'codex', args, {
        cwd: ctx.workspacePath,
        env: { ...process.env, CODEX_HOME: ctx.profile.codexHomeDir },
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: isWin,
        windowsHide: true,
      });

      let fullOutput = '';
      let stderrBuf = '';
      let lineBuf = '';
      let rateLimited = false;

      const onAbort = () => {
        child.kill();
        reject(new Error('Stage execution cancelled by user.'));
      };
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (chunk: Buffer) => {
        lineBuf += chunk.toString('utf8');
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? '';
        for (const line of lines) {
          const parsed = parseCodexJsonlLine(line);
          if (parsed.rateLimited) rateLimited = true;
          if (parsed.toolLabel) ctx.onToolActivity(parsed.toolLabel);
          if (parsed.textDelta) {
            fullOutput += parsed.textDelta;
            ctx.onChunk(parsed.textDelta);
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
        ctx.signal.removeEventListener('abort', onAbort);
        reject(new Error(`Could not launch Codex CLI: ${err.message}`));
      });

      child.on('exit', (code) => {
        ctx.signal.removeEventListener('abort', onAbort);
        if (lineBuf.trim()) {
          const parsed = parseCodexJsonlLine(lineBuf);
          if (parsed.textDelta) {
            fullOutput += parsed.textDelta;
            ctx.onChunk(parsed.textDelta);
          }
        }

        if (rateLimited) {
          resolve({
            outputText: fullOutput || stderrBuf || 'ChatGPT Plus usage window reached. Profile entered cooldown.',
            rateLimited: true,
            cooldownMinutes: 15,
          });
          return;
        }

        if (code !== 0) {
          reject(
            new Error(
              stderrBuf.trim().slice(-320) ||
                `Codex CLI exited with code ${code}. Verify login status for ${ctx.profile.label}.`,
            ),
          );
          return;
        }

        const proposedEdits = ctx.stageKey === 'code_draft' ? extractProposedEdits(fullOutput) : undefined;
        resolve({ outputText: fullOutput.trim(), proposedEdits });
      });
    });
  }
}
