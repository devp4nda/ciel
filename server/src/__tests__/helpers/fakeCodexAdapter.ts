import { listWorkspaceTree, readWorkspaceFile } from '../../tools/workspace.js';
import type { ProposedEditInput } from '../../tools/workspace.js';
import type {
  AgentRuntimeAdapter,
  LeadTurnExecutionContext,
  LeadTurnExecutionResult,
  StageExecutionContext,
  StageExecutionResult,
} from '../../runtimes/adapter.js';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Mission cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Mission cancelled.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'mission-output'
  );
}

/**
 * Deterministic test-only adapter mimicking Codex CLI streaming and staged diff outputs
 * so unit tests run completely offline without real OpenAI credentials.
 */
export class FakeCodexAdapter implements AgentRuntimeAdapter {
  readonly mode = 'codex' as const;

  constructor(private stepDelayMs = 10) {}

  private async streamLines(
    lines: string[],
    ctx: { signal: AbortSignal; onChunk: (chunk: string) => void },
  ): Promise<string> {
    let out = '';
    for (const line of lines) {
      await sleep(this.stepDelayMs, ctx.signal);
      const piece = `${line}\n`;
      out += piece;
      ctx.onChunk(piece);
    }
    return out.trim();
  }

  async runLeadTurn(ctx: LeadTurnExecutionContext): Promise<LeadTurnExecutionResult> {
    ctx.onToolActivity('load_project_context_pack');
    const tree = listWorkspaceTree(ctx.workspacePath, 25);
    const output = await this.streamLines(
      [
        `### Ciel Lead Response (${ctx.profile.label})`,
        `Context bytes: ${ctx.projectContextBlock.length}, entries: ${tree.length}`,
        `Prompt: ${ctx.prompt.trim().slice(0, 100)}`,
      ],
      ctx,
    );
    return { outputText: output };
  }

  async runStage(ctx: StageExecutionContext): Promise<StageExecutionResult> {
    const tree = listWorkspaceTree(ctx.workspacePath, 25);
    const shortGoal = ctx.prompt.trim().slice(0, 110);

    if (ctx.stageKey === 'reasoning') {
      const output = await this.streamLines(
        [
          `### Stage 1 · Reasoning Brief (${ctx.profile.label})`,
          `- **Mission Goal**: ${shortGoal}`,
          `- **Workspace Snapshot**: ${tree.length} entries`,
        ],
        ctx,
      );
      return { outputText: output };
    }

    if (ctx.stageKey === 'research') {
      ctx.onToolActivity('list_workspace_tree');
      await sleep(this.stepDelayMs, ctx.signal);
      if (ctx.webSearchEnabled) {
        ctx.onToolActivity('web_search');
        await sleep(this.stepDelayMs, ctx.signal);
      }

      const readme = tree.find((f) => /^readme\.md$/i.test(f));
      let readmeNote = 'No README.md detected.';
      if (readme) {
        ctx.onToolActivity(`read_file(${readme})`);
        const doc = readWorkspaceFile(ctx.workspacePath, readme, 1024);
        readmeNote = `Inspected ${readme} (${doc.content.length} chars read-only).`;
      }

      if (ctx.resolvedMode === 'quick_ask') {
        const output = await this.streamLines(
          [`### Quick Ask (${ctx.profile.label})`, `- ${shortGoal}`, `- ${readmeNote}`],
          ctx,
        );
        return { outputText: output };
      }

      const output = await this.streamLines(
        [`### Stage 2 · Research Findings (${ctx.profile.label})`, `- ${readmeNote}`],
        ctx,
      );
      return { outputText: output };
    }

    if (ctx.stageKey === 'planning') {
      const slug = slugify(ctx.prompt);
      const output = await this.streamLines(
        [
          `### Stage 3 · Implementation Plan (${ctx.profile.label})`,
          `1. Create \`office-deliverables/${slug}-spec.md\``,
          `2. Create \`office-deliverables/${slug}.ts\``,
        ],
        ctx,
      );
      return { outputText: output };
    }

    const slug = slugify(ctx.prompt);
    if (ctx.resolvedMode === 'quick_edit') {
      ctx.onToolActivity('quick_edit_patch');
      const relPath = `office-deliverables/${slug}-quick-edit.ts`;
      const output = await this.streamLines(
        [`### Quick Edit (${ctx.profile.label})`, `- Staged \`${relPath}\``],
        ctx,
      );
      return {
        outputText: output,
        proposedEdits: [
          {
            relativePath: relPath,
            action: 'create',
            proposedContent: `export const QUICK_EDIT_APPLIED = true;\n`,
            rationale: '1-stage Quick Edit deliverable staged for diff review.',
          },
        ],
      };
    }

    ctx.onToolActivity('stage_unified_diff');
    const output = await this.streamLines(
      [`### Stage 4 · Code Drafting (${ctx.profile.label})`, `- Staged deliverables for review.`],
      ctx,
    );
    const specContent = `# Mission Deliverable: ${shortGoal}\n${ctx.revisionFeedback ? `> Revision: ${ctx.revisionFeedback}\n` : ''}`;
    const codeContent = [
      `// Mission: ${shortGoal}`,
      `export function getMissionSummary() {`,
      `  return {`,
      `    mission: ${JSON.stringify(shortGoal)},`,
      `    webSearchUsed: ${ctx.webSearchEnabled},`,
      `    revised: ${Boolean(ctx.revisionFeedback)},`,
      `  };`,
      `}`,
      ``,
    ].join('\n');

    const proposedEdits: ProposedEditInput[] = [
      {
        relativePath: `office-deliverables/${slug}-spec.md`,
        action: 'create',
        proposedContent: specContent,
        rationale: 'Structured mission specification.',
      },
      {
        relativePath: `office-deliverables/${slug}.ts`,
        action: 'create',
        proposedContent: codeContent,
        rationale: ctx.revisionFeedback
          ? `Revised deliverable addressing: ${ctx.revisionFeedback}`
          : 'Typed starter module drafted for review.',
      },
    ];

    return { outputText: output, proposedEdits };
  }
}
